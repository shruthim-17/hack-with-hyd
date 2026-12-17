import { describe, expect, it } from 'vitest';
import { ACTION_IDS, actionDefinitionSchema, policyDecisionSchema } from '@phoenix/shared';
import { ActionRegistry } from '../../../src/actions/actionRegistry';
import { DEFAULT_SAFETY_POLICY, evaluate } from '../../../src/actions/safetyPolicy';
import type { AttemptSummary } from '../../../src/actions/ports';
import { baseCtx } from './fakes';

const registry = new ActionRegistry();
const policy = DEFAULT_SAFETY_POLICY;

describe('action registry', () => {
  it('registers every allow-listed action with all §11.1 fields', () => {
    expect(registry.list().map((a) => a.id)).toEqual([...ACTION_IDS]);
    for (const a of registry.list()) {
      expect(() => actionDefinitionSchema.parse(a)).not.toThrow();
      expect(typeof a.preconditions).toBe('function');
      expect(typeof a.handler).toBe('function');
      expect(a.timeoutMs).toBeGreaterThan(0);
    }
    expect(registry.definitions()[0]).not.toHaveProperty('handler');
  });

  it('never registers HIGH/CRITICAL actions as AUTOMATIC, even via overrides', () => {
    const r = new ActionRegistry({ ROLLBACK_DEPLOYMENT: { mode: 'AUTOMATIC' } });
    expect(r.get('ROLLBACK_DEPLOYMENT').mode).toBe('HUMAN_APPROVAL');
  });

  it('listPermittedActions only returns applicable, allowed actions', () => {
    const ids = registry.listPermittedActions(baseCtx({ category: 'DATABASE' }), policy);
    expect(ids).toContain('ROLLBACK_DEPLOYMENT');
    expect(ids).not.toContain('SCALE_OR_DROP_CACHE');
    expect(ids).not.toContain('WORKER_RECOVERY');
    const disabled = registry.listPermittedActions(baseCtx({ category: 'DATABASE' }), {
      ...policy,
      disabledActions: ['ROLLBACK_DEPLOYMENT'],
    });
    expect(disabled).not.toContain('ROLLBACK_DEPLOYMENT');
  });
});

describe('safetyPolicy.evaluate', () => {
  it('allows LOW-risk RESTART_SERVICE automatically in demo/dev', () => {
    for (const environment of ['demo', 'dev'] as const) {
      const d = evaluate(registry.get('RESTART_SERVICE'), baseCtx({ environment }), policy);
      expect(policyDecisionSchema.parse(d)).toMatchObject({ allowed: true, mode: 'AUTOMATIC', requiresApproval: false });
    }
  });

  it('HIGH-risk always needs approval, even if policy tries to make it automatic', () => {
    const d = evaluate(registry.get('ROLLBACK_DEPLOYMENT'), baseCtx(), {
      ...policy,
      allowAutomaticInProd: true,
      actionModes: { ROLLBACK_DEPLOYMENT: 'AUTOMATIC' },
    });
    expect(d).toMatchObject({ allowed: true, mode: 'HUMAN_APPROVAL', requiresApproval: true });
  });

  it('nothing is automatic in prod unless allowAutomaticInProd', () => {
    for (const id of ['RESTART_SERVICE', 'RETRY_API'] as const) {
      const d = evaluate(registry.get(id), baseCtx({ environment: 'prod', category: 'HTTP_ERRORS' }), policy);
      expect(d.requiresApproval).toBe(true);
      expect(d.mode).not.toBe('AUTOMATIC');
    }
    const enabled = evaluate(registry.get('RESTART_SERVICE'), baseCtx({ environment: 'prod' }), {
      ...policy,
      allowAutomaticInProd: true,
    });
    expect(enabled.mode).toBe('AUTOMATIC');
  });

  it('staging is never automatic', () => {
    const d = evaluate(registry.get('RESTART_SERVICE'), baseCtx({ environment: 'staging' }), policy);
    expect(d.requiresApproval).toBe(true);
  });

  it('denies disabled actions and MANUAL_ONLY actions', () => {
    const d = evaluate(registry.get('RESTART_SERVICE'), baseCtx(), { ...policy, disabledActions: ['RESTART_SERVICE'] });
    expect(d.allowed).toBe(false);
    const m = evaluate(registry.get('SCALE_OR_DROP_CACHE'), baseCtx({ category: 'MEMORY' }), policy);
    expect(m).toMatchObject({ allowed: false, mode: 'MANUAL_ONLY', requiresApproval: false });
  });

  it('policy can tighten a mode but cannot loosen MEDIUM risk to AUTOMATIC', () => {
    const tight = evaluate(registry.get('RESTART_SERVICE'), baseCtx(), { ...policy, actionModes: { RESTART_SERVICE: 'MANUAL_ONLY' } });
    expect(tight.allowed).toBe(false);
    const loose = evaluate(registry.get('RESTORE_CONFIGURATION'), baseCtx(), { ...policy, actionModes: { RESTORE_CONFIGURATION: 'AUTOMATIC' } });
    expect(loose.mode).toBe('HUMAN_APPROVAL');
  });

  it('checks preconditions (no rollback target → denied)', () => {
    const ctx = baseCtx();
    ctx.controlState = { ...ctx.controlState!, previousVersion: null };
    const d = evaluate(registry.get('ROLLBACK_DEPLOYMENT'), ctx, policy);
    expect(d.allowed).toBe(false);
    expect(d.reasons.join(' ')).toMatch(/Precondition failed/);
  });

  const attempt = (over: Partial<AttemptSummary>): AttemptSummary => ({
    actionId: 'RESTART_SERVICE',
    attempt: 1,
    automatic: true,
    status: 'SUCCEEDED',
    verificationPassed: true,
    finishedAt: '2026-12-17T09:00:00.000Z',
    ...over,
  });

  it('max 1 automatic attempt per incident+action', () => {
    const d = evaluate(registry.get('RESTART_SERVICE'), baseCtx({ priorAttempts: [attempt({})] }), policy);
    expect(d).toMatchObject({ allowed: true, requiresApproval: true });
  });

  it('after a failed attempt there is no automatic retry, for any action', () => {
    const ctx = baseCtx({
      category: 'WORKER',
      priorAttempts: [attempt({ status: 'SUCCEEDED', verificationPassed: false })],
    });
    const d = evaluate(registry.get('WORKER_RECOVERY'), ctx, policy);
    expect(d.requiresApproval).toBe(true);
    expect(d.reasons.join(' ')).toMatch(/no automatic retry/);
  });

  it('enforces attempt cap and cooldown', () => {
    const capped = evaluate(
      registry.get('ROLLBACK_DEPLOYMENT'),
      baseCtx({ priorAttempts: [attempt({ actionId: 'ROLLBACK_DEPLOYMENT', automatic: false })] }),
      policy,
    );
    expect(capped.allowed).toBe(false);
    const cooling = evaluate(
      registry.get('RESTART_SERVICE'),
      baseCtx({ lastExecutedAt: { RESTART_SERVICE: '2026-12-17T09:59:50.000Z' } }),
      policy,
    );
    expect(cooling.allowed).toBe(false);
    expect(cooling.reasons.join(' ')).toMatch(/Cooldown/);
  });
});

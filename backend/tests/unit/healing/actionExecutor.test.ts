import { describe, expect, it } from 'vitest';
import { DOMAIN_EVENTS, type Approval, type PolicyDecision } from '@phoenix/shared';
import { HealingError } from '../../../src/actions/errors';
import { idempotencyKeyFor, lockKeyFor } from '../../../src/actions/actionExecutor';
import { retryApiHandler, retryDelayMs } from '../../../src/actions/handlers/retryApiHandler';
import { baseCtx, FakeControl, FakeClock, fakeSleep } from './fakes';
import { buildHarness } from './harness';

const autoDecision = (actionId: PolicyDecision['actionId'] = 'RESTART_SERVICE'): PolicyDecision => ({
  actionId,
  allowed: true,
  mode: 'AUTOMATIC',
  requiresApproval: false,
  reasons: [],
});

const approvalOf = (over: Partial<Approval>): Approval => ({
  id: 'a'.repeat(24),
  incidentId: 'b'.repeat(24),
  incidentNumber: 'INC-0042',
  actionId: 'ROLLBACK_DEPLOYMENT',
  riskLevel: 'HIGH',
  requiredRole: 'DEVOPS',
  reason: 'r',
  evidenceRefs: [],
  expectedResult: '',
  blastRadius: '',
  memoryNote: null,
  status: 'APPROVED',
  requestedBy: 'phoenix-ai',
  decidedBy: 'd1',
  decisionReason: null,
  expiresAt: '2026-12-17T10:10:00.000Z',
  decidedAt: '2026-12-17T10:01:00.000Z',
  createdAt: '2026-12-17T10:00:00.000Z',
  ...over,
});

describe('ActionExecutor', () => {
  it('executes, records a RecoveryAction and emits started/executed', async () => {
    const h = buildHarness();
    const ctx = baseCtx();
    const out = await h.executor.execute({ ctx, actionId: 'RESTART_SERVICE', attempt: 1, authorization: { kind: 'automatic', decision: autoDecision() }, triggeredBy: 'phoenix-auto' });
    expect(out.kind).toBe('EXECUTED');
    if (out.kind !== 'EXECUTED') return;
    expect(out.recovery).toMatchObject({ status: 'SUCCEEDED', automatic: true, idempotencyKey: idempotencyKeyFor(ctx.incidentId, 'RESTART_SERVICE', 1) });
    expect(h.control.calls).toContain('restart');
    expect(h.events.names()).toEqual([DOMAIN_EVENTS.RECOVERY_STARTED, DOMAIN_EVENTS.RECOVERY_EXECUTED]);
    expect(h.locks.locks.size).toBe(0);
  });

  it('duplicate execution is prevented by the idempotency key', async () => {
    const h = buildHarness();
    const ctx = baseCtx();
    const req = { ctx, actionId: 'RESTART_SERVICE' as const, attempt: 1, authorization: { kind: 'automatic' as const, decision: autoDecision() }, triggeredBy: 'phoenix-auto' };
    await h.executor.execute(req);
    const again = await h.executor.execute(req);
    expect(again.kind).toBe('DUPLICATE');
    expect(h.control.calls.filter((c) => c === 'restart')).toHaveLength(1);
    expect(h.executions.rows).toHaveLength(1);
  });

  it('an approval can only be used for one execution', async () => {
    const h = buildHarness();
    const ctx = baseCtx({ incidentId: 'b'.repeat(24) });
    const approval = approvalOf({});
    const first = await h.executor.execute({ ctx, actionId: 'ROLLBACK_DEPLOYMENT', attempt: 1, authorization: { kind: 'approval', approval }, triggeredBy: 'd1' });
    expect(first.kind).toBe('EXECUTED');
    const second = await h.executor.execute({ ctx, actionId: 'ROLLBACK_DEPLOYMENT', attempt: 2, authorization: { kind: 'approval', approval }, triggeredBy: 'd1' });
    expect(second.kind).toBe('DUPLICATE');
    expect(h.control.calls.filter((c) => c === 'rollback')).toHaveLength(1);
  });

  it('lock prevents concurrent actions on one application', async () => {
    const h = buildHarness();
    let release!: () => void;
    h.control.behaviour.restart = () => new Promise((r) => (release = () => r({ ok: true, message: 'ok' })));
    const appId = 'c'.repeat(24);
    const p1 = h.executor.execute({ ctx: baseCtx({ applicationId: appId }), actionId: 'RESTART_SERVICE', attempt: 1, authorization: { kind: 'automatic', decision: autoDecision() }, triggeredBy: 'auto' });
    await new Promise((r) => setTimeout(r, 5));
    const p2 = await h.executor.execute({ ctx: baseCtx({ applicationId: appId }), actionId: 'RESTART_SERVICE', attempt: 1, authorization: { kind: 'automatic', decision: autoDecision() }, triggeredBy: 'auto' });
    expect(p2.kind).toBe('LOCKED');
    expect(h.locks.locks.has(lockKeyFor(appId))).toBe(true);
    release();
    expect((await p1).kind).toBe('EXECUTED');
    expect(h.locks.locks.size).toBe(0);
  });

  it('timeout aborts the handler and records TIMED_OUT', async () => {
    const h = buildHarness({ overrides: { RESTART_SERVICE: { timeoutMs: 20 } } });
    let aborted = false;
    h.control.behaviour.restart = (signal) =>
      new Promise((_, reject) => {
        signal.addEventListener('abort', () => {
          aborted = true;
          reject(new Error('aborted'));
        });
      });
    const out = await h.executor.execute({ ctx: baseCtx(), actionId: 'RESTART_SERVICE', attempt: 1, authorization: { kind: 'automatic', decision: autoDecision() }, triggeredBy: 'auto' });
    expect(out.kind).toBe('FAILED');
    if (out.kind === 'FAILED') expect(out.recovery.status).toBe('TIMED_OUT');
    expect(aborted).toBe(true);
    expect(h.events.names()).toContain(DOMAIN_EVENTS.RECOVERY_FAILED);
    expect(h.locks.locks.size).toBe(0);
  });

  it('handler failure records FAILED', async () => {
    const h = buildHarness();
    h.control.behaviour.restart = async () => ({ ok: false, message: 'control API refused' });
    const out = await h.executor.execute({ ctx: baseCtx(), actionId: 'RESTART_SERVICE', attempt: 1, authorization: { kind: 'automatic', decision: autoDecision() }, triggeredBy: 'auto' });
    expect(out.kind).toBe('FAILED');
    if (out.kind === 'FAILED') expect(out.recovery).toMatchObject({ status: 'FAILED', error: expect.stringContaining('refused') });
  });

  it('refuses rejected, expired, pending or mismatched approvals and non-automatic decisions', async () => {
    const h = buildHarness();
    const ctx = baseCtx({ incidentId: 'b'.repeat(24) });
    const run = (approval: Approval) =>
      h.executor.execute({ ctx, actionId: 'ROLLBACK_DEPLOYMENT', attempt: 1, authorization: { kind: 'approval', approval }, triggeredBy: 'x' }).then(
        () => 'OK',
        (e: unknown) => (e instanceof HealingError ? e.code : 'UNKNOWN'),
      );
    expect(await run(approvalOf({ status: 'REJECTED' }))).toBe('POLICY_DENIED');
    expect(await run(approvalOf({ status: 'EXPIRED' }))).toBe('APPROVAL_EXPIRED');
    expect(await run(approvalOf({ status: 'PENDING' }))).toBe('POLICY_DENIED');
    expect(await run(approvalOf({ actionId: 'RESTART_SERVICE' }))).toBe('POLICY_DENIED');
    await expect(
      h.executor.execute({ ctx, actionId: 'ROLLBACK_DEPLOYMENT', attempt: 1, authorization: { kind: 'automatic', decision: { ...autoDecision('ROLLBACK_DEPLOYMENT'), mode: 'HUMAN_APPROVAL', requiresApproval: true } }, triggeredBy: 'x' }),
    ).rejects.toMatchObject({ code: 'POLICY_DENIED' });
    expect(h.control.calls).toHaveLength(0);
    expect(h.executions.rows).toHaveLength(0);
  });
});

describe('RETRY_API handler', () => {
  it('uses bounded exponential backoff with jitter (cap 8s, max 4 tries)', async () => {
    expect(retryDelayMs(0, () => 1)).toBe(1000);
    expect(retryDelayMs(10, () => 1)).toBe(8000);
    expect(retryDelayMs(10, () => 0)).toBe(4000);
    const clock = new FakeClock();
    const control = new FakeControl();
    control.state.healthy = false;
    await expect(
      retryApiHandler({ ...baseCtx(), control, sleep: fakeSleep(clock), random: () => 1 }, new AbortController().signal),
    ).rejects.toThrow(/4 tries/);
    expect(control.calls.filter((c) => c === 'getState')).toHaveLength(4);
    control.state.healthy = true;
    const ok = await retryApiHandler({ ...baseCtx(), control, sleep: fakeSleep(clock), random: () => 1 }, new AbortController().signal);
    expect(ok.message).toMatch(/1 try/);
  });
});

import { describe, expect, it } from 'vitest';
import { DOMAIN_EVENTS } from '@phoenix/shared';
import { describePermittedActions, pickFallbackAction, renderActionCatalogue } from '../../../src/agents/healingAgent';
import { HEALTHY, UNHEALTHY } from './fakes';
import { buildHarness } from './harness';

const BEFORE = { responseTime: 4500, errorRate: 35, cpuUsage: 92, memoryUsage: 70, status: 'unhealthy' };

describe('SelfHealingEngine: demo path "DB failure after deploy"', () => {
  it('rollback needs approval, executes once approved, verifies and resolves', async () => {
    const h = buildHarness({ probe: [UNHEALTHY, HEALTHY] });
    const incident = h.incidents.add({ status: 'IDENTIFIED', category: 'DATABASE' });

    const permitted = await h.healing.permittedActions(incident, 'demo');
    expect(permitted.ids).toContain('ROLLBACK_DEPLOYMENT');
    expect(renderActionCatalogue(describePermittedActions(h.registry, permitted.decisions))).toMatch(/ROLLBACK_DEPLOYMENT \(HIGH risk, needs human approval\)/);
    expect(pickFallbackAction({ category: 'DATABASE', permitted: permitted.ids, activeFaults: ['DB_TIMEOUT'] })).toBe('ROLLBACK_DEPLOYMENT');

    const proposed = await h.healing.propose({ incident, environment: 'demo', actionId: 'ROLLBACK_DEPLOYMENT', reason: 'DB timeouts started after deploy v2.3.1', proposedBy: 'phoenix-ai', before: BEFORE });
    expect(proposed.kind).toBe('AWAITING_APPROVAL');
    if (proposed.kind !== 'AWAITING_APPROVAL') return;
    expect(h.control.calls).not.toContain('rollback');
    expect((await h.incidents.findById(incident.id))!.status).toBe('AWAITING_APPROVAL');

    await h.approvals.approve(proposed.approval.id, { id: 'user-devops', role: 'DEVOPS' });
    const current = (await h.incidents.findById(incident.id))!;
    const out = await h.healing.executeApproved({ approvalId: proposed.approval.id, incident: current, environment: 'demo', actor: { id: 'user-devops', role: 'DEVOPS' }, before: BEFORE });

    expect(out.kind).toBe('RESOLVED');
    expect(h.control.calls).toContain('rollback-target:v2.3.0');
    const final = (await h.incidents.findById(incident.id))!;
    expect(final.status).toBe('RESOLVED');
    expect(final.resolvedAt).not.toBeNull();
    expect(h.events.names()).toContain(DOMAIN_EVENTS.RECOVERY_VERIFIED);
    const statuses = h.timeline.entries.filter((e) => e.type === 'incident.transitioned').map((e) => e.data?.to);
    expect(statuses).toEqual(['AWAITING_APPROVAL', 'MITIGATING', 'MONITORING', 'RESOLVED']);
  });

  it('a rejected approval never executes and escalates', async () => {
    const h = buildHarness();
    const incident = h.incidents.add({ status: 'IDENTIFIED' });
    const proposed = await h.healing.propose({ incident, environment: 'demo', actionId: 'ROLLBACK_DEPLOYMENT', reason: 'r', proposedBy: 'phoenix-ai', before: null });
    if (proposed.kind !== 'AWAITING_APPROVAL') throw new Error('expected approval');
    const rejected = await h.approvals.reject(proposed.approval.id, { id: 'd1', role: 'DEVOPS' }, 'Release is a hotfix');
    const escalated = await h.healing.handleRejected((await h.incidents.findById(incident.id))!, rejected);
    expect(escalated.status).toBe('ESCALATED');
    await expect(
      h.healing.executeApproved({ approvalId: rejected.id, incident: escalated, environment: 'demo', actor: { id: 'd2', role: 'ADMIN' }, before: null }),
    ).rejects.toMatchObject({ code: 'POLICY_DENIED' });
    expect(h.control.calls).not.toContain('rollback');
  });

  it('an expired approval never executes', async () => {
    const h = buildHarness();
    const incident = h.incidents.add({ status: 'IDENTIFIED' });
    const proposed = await h.healing.propose({ incident, environment: 'demo', actionId: 'ROLLBACK_DEPLOYMENT', reason: 'r', proposedBy: 'phoenix-ai', before: null });
    if (proposed.kind !== 'AWAITING_APPROVAL') throw new Error('expected approval');
    h.clock.advance(11 * 60_000);
    await h.approvals.expireStale();
    await expect(
      h.healing.executeApproved({ approvalId: proposed.approval.id, incident: (await h.incidents.findById(incident.id))!, environment: 'demo', actor: { id: 'd1', role: 'DEVOPS' }, before: null }),
    ).rejects.toMatchObject({ code: 'APPROVAL_EXPIRED' });
    expect(h.control.calls).not.toContain('rollback');
  });

  it('rejects AI-invented action ids', async () => {
    const h = buildHarness();
    const incident = h.incidents.add();
    await expect(
      h.healing.propose({ incident, environment: 'demo', actionId: 'DELETE_DATABASE', reason: 'r', proposedBy: 'phoenix-ai', before: null }),
    ).rejects.toMatchObject({ code: 'POLICY_DENIED' });
  });
});

describe('SelfHealingEngine: automatic path', () => {
  it('LOW-risk restart runs automatically in demo and resolves after verification', async () => {
    const h = buildHarness({ probe: [HEALTHY] });
    h.control.state = { ...h.control.state, activeFaults: ['SERVER_UNAVAILABLE'] };
    const incident = h.incidents.add({ status: 'IDENTIFIED', category: 'AVAILABILITY' });
    const out = await h.healing.propose({ incident, environment: 'demo', actionId: 'RESTART_SERVICE', reason: 'r', proposedBy: 'phoenix-ai', before: BEFORE });
    expect(out.kind).toBe('RESOLVED');
    expect(h.executions.rows[0]).toMatchObject({ automatic: true, attempt: 1 });
  });

  it('nothing is automatic in prod: restart waits for approval', async () => {
    const h = buildHarness();
    const incident = h.incidents.add({ status: 'IDENTIFIED', category: 'AVAILABILITY' });
    const out = await h.healing.propose({ incident, environment: 'prod', actionId: 'RESTART_SERVICE', reason: 'r', proposedBy: 'phoenix-ai', before: null });
    expect(out.kind).toBe('AWAITING_APPROVAL');
    expect(h.control.calls).not.toContain('restart');
  });

  it('stubborn fault: first automatic attempt fails verification, escalates, and is never retried automatically', async () => {
    const h = buildHarness({ probe: [UNHEALTHY] });
    const incident = h.incidents.add({ status: 'IDENTIFIED', category: 'AVAILABILITY' });
    const first = await h.healing.propose({ incident, environment: 'demo', actionId: 'RESTART_SERVICE', reason: 'r', proposedBy: 'phoenix-ai', before: BEFORE });
    expect(first.kind).toBe('ESCALATED');
    let current = (await h.incidents.findById(incident.id))!;
    expect(current.status).toBe('ESCALATED');
    expect(current.resolvedAt).toBeNull();
    expect(h.executions.rows[0]!.verification).toMatchObject({ passed: false });
    expect(h.events.names()).toEqual(expect.arrayContaining([DOMAIN_EVENTS.RECOVERY_FAILED, DOMAIN_EVENTS.INCIDENT_ESCALATED]));

    // The orchestrator proposes again: policy must demand a human now.
    const second = await h.healing.propose({ incident: current, environment: 'demo', actionId: 'RESTART_SERVICE', reason: 'retry', proposedBy: 'phoenix-ai', before: BEFORE });
    expect(second.kind).toBe('AWAITING_APPROVAL');
    expect(h.control.calls.filter((c) => c === 'restart')).toHaveLength(1);
    current = (await h.incidents.findById(incident.id))!;
    expect(current.status).toBe('ESCALATED');
  });

  it('handler failure escalates without verification', async () => {
    const h = buildHarness();
    h.control.behaviour.restart = async () => ({ ok: false, message: 'control API unreachable' });
    const incident = h.incidents.add({ status: 'IDENTIFIED', category: 'AVAILABILITY' });
    const out = await h.healing.propose({ incident, environment: 'demo', actionId: 'RESTART_SERVICE', reason: 'r', proposedBy: 'phoenix-ai', before: null });
    expect(out.kind).toBe('ESCALATED');
    expect(h.probe.calls).toBe(0);
    expect((await h.incidents.findById(incident.id))!.status).toBe('ESCALATED');
  });
});

import { describe, expect, it } from 'vitest';
import { DOMAIN_EVENTS } from '@phoenix/shared';
import { HealingError } from '../../../src/actions/errors';
import { buildHarness } from './harness';

async function setup(actionId: 'ROLLBACK_DEPLOYMENT' | 'RESTORE_CONFIGURATION' = 'ROLLBACK_DEPLOYMENT', requestedBy = 'user-alice') {
  const h = buildHarness();
  const incident = h.incidents.add({ status: 'AWAITING_APPROVAL' });
  const approval = await h.approvals.request({
    incident,
    action: h.registry.get(actionId),
    reason: 'DB timeouts began 40s after deploy v2.3.1',
    evidenceRefs: ['log:abc'],
    memoryNote: null,
    requestedBy,
  });
  return { h, incident, approval };
}

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return e instanceof HealingError ? e.code : 'UNKNOWN';
  }
};

describe('ApprovalService', () => {
  it('creates approvals with a 10-minute expiry and emits approval.requested', async () => {
    const { h, approval } = await setup();
    expect(Date.parse(approval.expiresAt) - Date.parse(approval.createdAt)).toBe(10 * 60_000);
    expect(approval).toMatchObject({ status: 'PENDING', riskLevel: 'HIGH', requiredRole: 'DEVOPS' });
    expect(h.events.names()).toContain(DOMAIN_EVENTS.APPROVAL_REQUESTED);
  });

  it('viewer (insufficient role) cannot approve or reject', async () => {
    const { h, approval } = await setup();
    expect(await code(h.approvals.approve(approval.id, { id: 'v1', role: 'VIEWER' }))).toBe('FORBIDDEN');
    expect(await code(h.approvals.reject(approval.id, { id: 'v1', role: 'VIEWER' }, 'nope nope'))).toBe('FORBIDDEN');
    expect((await h.approvalsRepo.findById(approval.id))!.status).toBe('PENDING');
  });

  it('DEVOPS cannot approve an ADMIN-only action', async () => {
    const { h, approval } = await setup();
    h.approvalsRepo.rows[0]!.requiredRole = 'ADMIN';
    expect(await code(h.approvals.approve(approval.id, { id: 'd1', role: 'DEVOPS' }))).toBe('FORBIDDEN');
    expect(await code(h.approvals.approve(approval.id, { id: 'a1', role: 'ADMIN' }))).toBe('OK');
  });

  it('blocks self-approval for HIGH risk, allows it for MEDIUM', async () => {
    const { h, approval } = await setup('ROLLBACK_DEPLOYMENT', 'user-alice');
    expect(await code(h.approvals.approve(approval.id, { id: 'user-alice', role: 'ADMIN' }))).toBe('FORBIDDEN');
    expect(await code(h.approvals.approve(approval.id, { id: 'user-bob', role: 'DEVOPS' }))).toBe('OK');

    const med = await setup('RESTORE_CONFIGURATION', 'user-alice');
    expect(await code(med.h.approvals.approve(med.approval.id, { id: 'user-alice', role: 'DEVOPS' }))).toBe('OK');
  });

  it('reject requires a reason', async () => {
    const { h, approval } = await setup();
    expect(await code(h.approvals.reject(approval.id, { id: 'd1', role: 'DEVOPS' }, ''))).toBe('VALIDATION_ERROR');
    expect(await code(h.approvals.reject(approval.id, { id: 'd1', role: 'DEVOPS' }, '  '))).toBe('VALIDATION_ERROR');
    const r = await h.approvals.reject(approval.id, { id: 'd1', role: 'DEVOPS' }, 'Rollback window closed');
    expect(r).toMatchObject({ status: 'REJECTED', decisionReason: 'Rollback window closed', decidedBy: 'd1' });
  });

  it('rejected approval can never be approved or executed', async () => {
    const { h, incident, approval } = await setup();
    await h.approvals.reject(approval.id, { id: 'd1', role: 'DEVOPS' }, 'not now please');
    expect(await code(h.approvals.approve(approval.id, { id: 'd2', role: 'ADMIN' }))).toBe('CONFLICT');
    expect(await code(h.approvals.assertExecutable(approval.id, incident.id))).toBe('POLICY_DENIED');
  });

  it('expired approval cannot be approved or executed; expireStale marks pending ones', async () => {
    const { h, incident, approval } = await setup();
    h.clock.advance(10 * 60_000 + 1);
    expect(await code(h.approvals.approve(approval.id, { id: 'd1', role: 'DEVOPS' }))).toBe('APPROVAL_EXPIRED');
    expect((await h.approvalsRepo.findById(approval.id))!.status).toBe('EXPIRED');
    expect(await code(h.approvals.assertExecutable(approval.id, incident.id))).toBe('APPROVAL_EXPIRED');

    const second = await setup();
    second.h.clock.advance(11 * 60_000);
    const expired = await second.h.approvals.expireStale();
    expect(expired.map((a) => a.id)).toEqual([second.approval.id]);
    expect(await code(second.h.approvals.approve(second.approval.id, { id: 'd1', role: 'DEVOPS' }))).toBe('APPROVAL_EXPIRED');
  });

  it('a decided approval cannot be decided twice', async () => {
    const { h, approval } = await setup();
    await h.approvals.approve(approval.id, { id: 'd1', role: 'DEVOPS' });
    expect(await code(h.approvals.reject(approval.id, { id: 'd2', role: 'ADMIN' }, 'changed my mind'))).toBe('CONFLICT');
  });
});

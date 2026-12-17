import { describe, expect, it } from 'vitest';
import { DOMAIN_EVENTS, verificationProgressSchema } from '@phoenix/shared';
import { checkSample, redeemVerificationPass, type VerificationPass } from '../../../src/engines/verificationEngine';
import { buildVerificationReport } from '../../../src/agents/verificationAgent';
import { HEALTHY, UNHEALTHY } from '../healing/fakes';
import { buildHarness } from '../healing/harness';

const BEFORE = { responseTime: 4500, errorRate: 35, cpuUsage: 92, memoryUsage: 70, status: 'unhealthy' };

async function monitoringIncidentWithAction(h: ReturnType<typeof buildHarness>, status: 'SUCCEEDED' | 'FAILED' = 'SUCCEEDED') {
  const incident = h.incidents.add({ status: 'MONITORING' });
  const rec = await h.executions.create({
    incidentId: incident.id,
    actionId: 'RESTART_SERVICE',
    attempt: 1,
    idempotencyKey: `${incident.id}:RESTART_SERVICE:1`,
    status,
    automatic: true,
    triggeredBy: 'phoenix-auto',
    approvalId: null,
    startedAt: null,
    finishedAt: null,
    error: status === 'FAILED' ? 'control API refused' : null,
    verification: null,
  });
  return { incident, rec: rec! };
}

describe('VerificationEngine', () => {
  it('checks health, availability, latency, error rate, CPU and memory per sample', () => {
    const t = { latencyMs: 2000, errorRatePct: 10, cpuPct: 85, memoryPct: 90 };
    expect(checkSample(HEALTHY, t).healthy).toBe(true);
    const bad = checkSample(UNHEALTHY, t);
    expect(bad.healthy).toBe(false);
    expect(bad.failures.join(' ')).toMatch(/health endpoint.*latency.*error rate.*CPU/);
  });

  it('passes only after 3+ consecutive healthy samples AND the 15s demo window, then resolves', async () => {
    const h = buildHarness({ probe: [UNHEALTHY, HEALTHY, HEALTHY, HEALTHY] });
    const { incident, rec } = await monitoringIncidentWithAction(h);
    const out = await h.verification.verifyRecovery({ incident, recoveryActionId: rec.id, before: BEFORE });
    expect(out.passed).toBe(true);
    expect(out.result.samples).toBe(4);
    expect(out.result.elapsedSeconds).toBeGreaterThanOrEqual(15);
    expect(out.result.consecutiveHealthy).toBeGreaterThanOrEqual(3);
    expect(out.incident.status).toBe('RESOLVED');
    expect(out.recovery.verification).toMatchObject({ passed: true, before: BEFORE, after: expect.objectContaining({ status: 'healthy' }) });
    const progress = h.events.events.filter((e) => e.name === DOMAIN_EVENTS.VERIFICATION_PROGRESS);
    expect(progress).toHaveLength(4);
    for (const p of progress) expect(() => verificationProgressSchema.parse(p.payload)).not.toThrow();
    expect(buildVerificationReport('RESTART_SERVICE', out.result)).toMatch(/latency 4500ms→180ms, errors 35%→0%/);
  });

  it('a flapping service fails: never resolves, records the failed attempt, escalates', async () => {
    const h = buildHarness({ probe: [HEALTHY, HEALTHY, UNHEALTHY, HEALTHY, HEALTHY, UNHEALTHY, HEALTHY] });
    const { incident, rec } = await monitoringIncidentWithAction(h);
    const out = await h.verification.verifyRecovery({ incident, recoveryActionId: rec.id, before: BEFORE });
    expect(out.passed).toBe(false);
    expect(out.incident.status).toBe('ESCALATED');
    expect(out.incident.resolvedAt).toBeNull();
    expect((await h.executions.findById(rec.id))!.verification).toMatchObject({ passed: false });
    expect(h.events.names()).toEqual(expect.arrayContaining([DOMAIN_EVENTS.RECOVERY_FAILED, DOMAIN_EVENTS.INCIDENT_ESCALATED]));
    expect(h.events.names()).not.toContain(DOMAIN_EVENTS.RECOVERY_VERIFIED);
  });

  it('probe errors count as unhealthy samples', async () => {
    const h = buildHarness({ probe: [new Error('ECONNREFUSED')] });
    const { incident, rec } = await monitoringIncidentWithAction(h);
    const out = await h.verification.verifyRecovery({ incident, recoveryActionId: rec.id, before: null });
    expect(out.passed).toBe(false);
    expect(out.result.reason).toMatch(/unavailable|unreachable/);
  });

  it('a failed recovery action is never verified as passed', async () => {
    const h = buildHarness({ probe: [HEALTHY] });
    const { incident, rec } = await monitoringIncidentWithAction(h, 'FAILED');
    const out = await h.verification.verifyRecovery({ incident, recoveryActionId: rec.id, before: null });
    expect(out.passed).toBe(false);
    expect(h.probe.calls).toBe(0);
    expect(out.incident.status).toBe('ESCALATED');
  });

  it('forged passes cannot resolve an incident', async () => {
    const h = buildHarness();
    const incident = h.incidents.add({ status: 'MONITORING' });
    const forged: VerificationPass = { incidentId: incident.id, recoveryActionId: 'x', passed: true, issuedAt: new Date().toISOString() };
    await expect(h.incidentEngine.resolveVerified(incident.id, forged, 'trust me')).rejects.toMatchObject({ code: 'ILLEGAL_TRANSITION' });
    expect(redeemVerificationPass(forged, incident.id)).toBe(false);
    expect((await h.incidents.findById(incident.id))!.status).toBe('MONITORING');
  });
});

import { describe, expect, it } from 'vitest';
import { DOMAIN_EVENTS, INCIDENT_STATUSES, isAllowedTransition } from '@phoenix/shared';
import { describeIncidentState, manualNextStatuses } from '../../../src/agents/incidentAgent';
import { HealingError } from '../../../src/actions/errors';
import { buildHarness } from '../healing/harness';

describe('IncidentResponseEngine.transition', () => {
  it('rejects DETECTED → RESOLVED with ILLEGAL_TRANSITION', async () => {
    const h = buildHarness();
    const inc = h.incidents.add({ status: 'DETECTED' });
    await expect(h.incidentEngine.transition(inc.id, 'DETECTED', 'RESOLVED', 'skip')).rejects.toMatchObject({
      code: 'ILLEGAL_TRANSITION',
    });
    expect((await h.incidents.findById(inc.id))!.status).toBe('DETECTED');
  });

  it('rejects every illegal pair and never allows RESOLVED via transition()', async () => {
    for (const from of INCIDENT_STATUSES) {
      for (const to of INCIDENT_STATUSES) {
        if (isAllowedTransition(from, to) && to !== 'RESOLVED') continue;
        const h = buildHarness();
        const inc = h.incidents.add({ status: from });
        const err = await h.incidentEngine.transition(inc.id, from, to, 'x').catch((e: unknown) => e);
        expect(err).toBeInstanceOf(HealingError);
        expect((err as HealingError).code).toBe('ILLEGAL_TRANSITION');
      }
    }
  });

  it('walks the legal lifecycle, writes the timeline and emits transitions', async () => {
    const h = buildHarness();
    const inc = h.incidents.add({ status: 'DETECTED' });
    await h.incidentEngine.transition(inc.id, 'DETECTED', 'INVESTIGATING', 'AI investigation queued');
    await h.incidentEngine.transition(inc.id, 'INVESTIGATING', 'IDENTIFIED', 'root cause found');
    expect((await h.incidents.findById(inc.id))!.status).toBe('IDENTIFIED');
    expect(h.timeline.entries.map((e) => e.stage)).toEqual(['INVESTIGATE', 'ROOT_CAUSE']);
    expect(h.events.names()).toEqual([DOMAIN_EVENTS.INCIDENT_TRANSITIONED, DOMAIN_EVENTS.INCIDENT_TRANSITIONED]);
  });

  it('uses the expected `from` as an atomic guard (stale caller gets CONFLICT)', async () => {
    const h = buildHarness();
    const inc = h.incidents.add({ status: 'INVESTIGATING' });
    await h.incidentEngine.transition(inc.id, 'INVESTIGATING', 'IDENTIFIED', 'a');
    await expect(h.incidentEngine.transition(inc.id, 'INVESTIGATING', 'ESCALATED', 'b')).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(h.incidentEngine.transition('f'.repeat(24), 'INVESTIGATING', 'IDENTIFIED', 'c')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('escalate emits incident.escalated; close sets closedAt', async () => {
    const h = buildHarness();
    const inc = h.incidents.add({ status: 'MITIGATING' });
    await h.incidentEngine.escalate(inc.id, 'MITIGATING', 'action failed');
    expect(h.events.names()).toContain(DOMAIN_EVENTS.INCIDENT_ESCALATED);
    const closed = await h.incidentEngine.transition(inc.id, 'ESCALATED', 'CLOSED', 'fixed by on-call');
    expect(closed.closedAt).not.toBeNull();
  });

  it('incident agent never offers RESOLVED as a manual next status', () => {
    expect(manualNextStatuses('MONITORING')).toEqual(['ESCALATED']);
    expect(
      describeIncidentState({ number: 'INC-0042', applicationName: 'shopnest-checkout', severity: 'P1', status: 'AWAITING_APPROVAL' }),
    ).toMatch(/INC-0042 \(P1 HIGH\)/);
  });
});

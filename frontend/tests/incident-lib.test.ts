import {
  citedRefs,
  isOpen,
  latestRecovery,
  memorySummary,
  mergeSteps,
  outcomeWord,
  pendingApprovalFor,
} from '@/lib/incident';
import type { RecoveryAction } from '@phoenix/shared';
import { approval, INCIDENT_ID, report } from './fixtures';

describe('incident helpers', () => {
  it('detects open statuses', () => {
    expect(isOpen('AWAITING_APPROVAL')).toBe(true);
    expect(isOpen('RESOLVED')).toBe(false);
    expect(isOpen('ESCALATED')).toBe(false);
  });

  it('picks only a pending approval for the same incident', () => {
    const other = { ...approval, id: 'b'.repeat(24), incidentId: 'c'.repeat(24) };
    const done = { ...approval, id: 'd'.repeat(24), status: 'APPROVED' as const };
    expect(pendingApprovalFor([other, done], INCIDENT_ID)).toBeNull();
    expect(pendingApprovalFor([other, approval], INCIDENT_ID)?.id).toBe(approval.id);
    expect(pendingApprovalFor(undefined, INCIDENT_ID)).toBeNull();
  });

  it('returns the latest recovery attempt', () => {
    const base = { startedAt: '2026-01-01T00:00:00.000Z' } as RecoveryAction;
    const a = { ...base, id: '1', attempt: 1 } as RecoveryAction;
    const b = { ...base, id: '2', attempt: 2 } as RecoveryAction;
    expect(latestRecovery([a, b])?.id).toBe('2');
    expect(latestRecovery([])).toBeNull();
  });

  it('summarises memory influence by outcome label and backend', () => {
    expect(memorySummary(report)).toEqual({
      used: 2,
      successes: 1,
      failures: 1,
      backend: 'local-fallback',
      bankId: 'phoenix-checkout-api',
      fallbackReason: 'Hindsight unreachable',
    });
    expect(memorySummary(null).used).toBe(0);
  });

  it('merges stored and live steps without duplicates', () => {
    const live = [
      {
        incidentId: INCIDENT_ID,
        reportId: report.id,
        step: 'collecting_evidence' as const,
        message: 'dup',
        at: report.startedAt,
      },
      {
        incidentId: INCIDENT_ID,
        reportId: report.id,
        step: 'reasoning' as const,
        message: 'thinking',
        at: '2026-12-17T10:00:05.000Z',
      },
    ];
    const steps = mergeSteps(report, live);
    expect(steps.map((s) => s.step)).toEqual(['collecting_evidence', 'reasoning']);
    expect(steps[0]!.message).toBe('Collected 12 log lines');
    expect(mergeSteps(null, live)).toHaveLength(2);
  });

  it('collects cited refs and outcome words', () => {
    expect(citedRefs(report)).toEqual(['log:abc123']);
    expect(outcomeWord({ outcome: null, label: 'SUCCESSFUL_FIX' })).toBe('SUCCESS');
    expect(outcomeWord({ outcome: 'FAILED', label: 'FAILED_FIX' })).toBe('FAILED');
  });
});

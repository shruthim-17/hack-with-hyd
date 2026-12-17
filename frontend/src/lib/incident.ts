import type {
  Approval,
  IncidentStatus,
  InvestigationProgress,
  InvestigationReport,
  MemoryMatch,
  MemoryRecall,
  RecoveryAction,
} from '@phoenix/shared';

/** Pure helpers shared by Stage Mode, Incident Details and the investigation center. */

export const OPEN_STATUSES: readonly IncidentStatus[] = [
  'DETECTED',
  'INVESTIGATING',
  'IDENTIFIED',
  'AWAITING_APPROVAL',
  'MITIGATING',
  'MONITORING',
];

export function isOpen(status: IncidentStatus): boolean {
  return OPEN_STATUSES.includes(status);
}

/** Newest pending approval for an incident. Socket upserts can add other incidents' approvals to a cached list. */
export function pendingApprovalFor(
  approvals: readonly Approval[] | undefined,
  incidentId: string | undefined,
): Approval | null {
  if (!approvals || !incidentId) return null;
  const pending = approvals
    .filter((a) => a.incidentId === incidentId && a.status === 'PENDING')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return pending[0] ?? null;
}

/** Most recent recovery attempt (highest attempt, then latest start). */
export function latestRecovery(
  history: readonly RecoveryAction[] | undefined,
): RecoveryAction | null {
  if (!history?.length) return null;
  return [...history].sort(
    (a, b) => b.attempt - a.attempt || (b.startedAt ?? '').localeCompare(a.startedAt ?? ''),
  )[0]!;
}

/** Merge the report's stored steps with live `investigation:progress` events for the same report. */
export function mergeSteps(
  report: InvestigationReport | null | undefined,
  live: readonly InvestigationProgress[] | undefined,
): { step: InvestigationProgress['step']; message: string; at: string }[] {
  const byStep = new Map<
    string,
    { step: InvestigationProgress['step']; message: string; at: string }
  >();
  for (const s of report?.steps ?? []) byStep.set(s.step, s);
  for (const s of live ?? []) {
    if (!report || s.reportId === report.id || report.status !== 'COMPLETED') {
      if (!byStep.has(s.step)) byStep.set(s.step, { step: s.step, message: s.message, at: s.at });
    }
  }
  return [...byStep.values()].sort((a, b) => a.at.localeCompare(b.at));
}

export interface MemorySummary {
  used: number;
  successes: number;
  failures: number;
  backend: MemoryRecall['backend'] | null;
  bankId: string | null;
  fallbackReason: string | null;
}

/** How memory shaped one decision: counts by outcome label + which backend answered. */
export function memorySummary(report: InvestigationReport | null | undefined): MemorySummary {
  const matches: MemoryMatch[] = report?.memory?.matches ?? [];
  return {
    used: matches.length,
    successes: matches.filter((m) => m.label === 'SUCCESSFUL_FIX').length,
    failures: matches.filter((m) => m.label === 'FAILED_FIX' || m.label === 'ESCALATED').length,
    backend: report?.memory?.backend ?? null,
    bankId: report?.memory?.bankId ?? null,
    fallbackReason: report?.memory?.fallbackReason ?? null,
  };
}

/** Cited evidence refs across all facts (deduplicated). */
export function citedRefs(report: InvestigationReport | null | undefined): string[] {
  return [...new Set((report?.output?.facts ?? []).flatMap((f) => f.evidenceRefs))];
}

/** Outcome label in plain words for memory matches: SUCCESS / FAILED / … */
export function outcomeWord(m: Pick<MemoryMatch, 'outcome' | 'label'>): string {
  if (m.outcome) return m.outcome;
  if (m.label === 'SUCCESSFUL_FIX') return 'SUCCESS';
  if (m.label === 'FAILED_FIX') return 'FAILED';
  return m.label;
}

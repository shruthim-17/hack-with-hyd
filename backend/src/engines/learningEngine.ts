import type {
  ActionId,
  Category,
  FeedbackInput,
  InvestigationReport,
  LearningCurve,
  MemoryStatistics,
  RecoveryOutcome,
} from '@phoenix/shared';
import type { MemoryMirrorRecord, RetainInput } from '../integrations/memory/types';
import type { MemoryEngine, RetainResult } from './memoryEngine';

/**
 * Continuous learning (spec §13): "Phoenix learns through memory and feedback".
 * Feedback re-retains to Hindsight with the same documentId (upsert); outcomes feed
 * per-action effectiveness and AI-accuracy statistics; learning curve per fingerprint.
 */

/** Apply human feedback to a retained incident and re-retain (same documentId = incidentId). */
export async function applyFeedback(
  engine: MemoryEngine,
  retained: RetainInput,
  feedback: FeedbackInput,
): Promise<{ input: RetainInput; result: RetainResult }> {
  const notes = [
    feedback.confirmed ? 'Engineer confirmed the AI diagnosis.' : 'Engineer corrected the AI diagnosis.',
    feedback.recommendationHelpful === false ? 'The recommended action was marked unhelpful.' : null,
    feedback.recommendationHelpful === true ? 'The recommended action was marked helpful.' : null,
    feedback.notes ?? null,
  ]
    .filter(Boolean)
    .join(' ');
  const input: RetainInput = {
    ...retained,
    confirmedRootCause: feedback.correctedRootCause ?? (feedback.confirmed ? retained.rootCause : retained.confirmedRootCause),
    feedbackNotes: [retained.feedbackNotes, notes].filter(Boolean).join(' ') || null,
  };
  const result = await engine.retain(input);
  return { input, result };
}

export type ActionPerformance = MemoryStatistics['actionPerformance'][number];

/** Per-action, per-category effectiveness = successes / (successes + failures). */
export function actionEffectiveness(
  records: ReadonlyArray<Pick<MemoryMirrorRecord, 'recoveryAction' | 'category' | 'outcome'>>,
): ActionPerformance[] {
  const map = new Map<string, { actionId: ActionId; category: Category; successes: number; failures: number }>();
  for (const r of records) {
    if (!r.recoveryAction || (r.outcome !== 'SUCCESS' && r.outcome !== 'FAILED')) continue;
    const key = `${r.recoveryAction}|${r.category}`;
    const e = map.get(key) ?? { actionId: r.recoveryAction, category: r.category, successes: 0, failures: 0 };
    if (r.outcome === 'SUCCESS') e.successes++;
    else e.failures++;
    map.set(key, e);
  }
  return [...map.values()]
    .map((e) => ({ ...e, effectiveness: Math.round((e.successes / (e.successes + e.failures)) * 1000) / 1000 }))
    .sort((a, b) => b.effectiveness - a.effectiveness || b.successes - a.successes);
}

export function outcomeCounts(records: ReadonlyArray<{ outcome: RecoveryOutcome }>): Record<RecoveryOutcome, number> {
  const out: Record<RecoveryOutcome, number> = { SUCCESS: 0, FAILED: 0, REJECTED: 0, ESCALATED: 0 };
  for (const r of records) out[r.outcome]++;
  return out;
}

/** AI accuracy: share of diagnoses confirmed vs corrected. Null when there is no feedback yet (shown honestly). */
export function aiAccuracy(feedback: ReadonlyArray<{ confirmed: boolean }>): {
  confirmed: number;
  corrected: number;
  total: number;
  accuracy: number | null;
} {
  const confirmed = feedback.filter((f) => f.confirmed).length;
  const total = feedback.length;
  return { confirmed, corrected: total - confirmed, total, accuracy: total ? Math.round((confirmed / total) * 1000) / 1000 : null };
}

export interface LearningCurveEntry {
  incident: { id: string; number: string; detectedAt: string };
  /** Latest completed investigation report for this incident (null if none). */
  report: InvestigationReport | null;
  mttrMs: number | null;
  outcome: RecoveryOutcome | null;
}

/** Learning curve for repeated incidents with the same fingerprint, oldest first (spec §13). */
export function buildLearningCurve(params: {
  fingerprint: string;
  applicationName: string;
  category: Category;
  entries: readonly LearningCurveEntry[];
}): LearningCurve {
  const points = [...params.entries]
    .sort((a, b) => Date.parse(a.incident.detectedAt) - Date.parse(b.incident.detectedAt) || a.incident.number.localeCompare(b.incident.number))
    .map((e) => ({
      incidentId: e.incident.id,
      incidentNumber: e.incident.number,
      detectedAt: e.incident.detectedAt,
      memoryMode: e.report?.memoryMode ?? 'OFF',
      confidence: e.report?.output?.confidence ?? null,
      mttrMs: e.mttrMs,
      outcome: e.outcome,
      memoriesUsed: (e.report?.memory?.matches ?? []).map((m) => ({
        memoryId: m.memoryId,
        text: m.text,
        label: m.label,
        backend: m.backend,
      })),
    }));
  return { fingerprint: params.fingerprint, applicationName: params.applicationName, category: params.category, points };
}

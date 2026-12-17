import {
  DEFAULTS,
  hindsightBankId,
  type LearnedRunbook,
  type RecoveryOutcome,
} from '@phoenix/shared';
import { cosineSimilarity, type EmbeddingProvider } from '../embeddings/hashEmbedding';
import { systemClock, type Clock } from '../ai/types';
import { OUTCOME_LABEL } from './content';
import type {
  AppRef,
  MemoryMirrorRecord,
  MemoryMirrorRepo,
  MemoryStore,
  RecallHit,
  RecallQuery,
  RetainInput,
} from './types';

/** Outcome contribution to ranking. Failed fixes still surface (as negative evidence), just lower. */
export const OUTCOME_SCORE: Record<RecoveryOutcome, number> = {
  SUCCESS: 1,
  FAILED: 0.5,
  ESCALATED: 0.4,
  REJECTED: 0.3,
};
export const RECENCY_HALF_LIFE_DAYS = 30;

/** rank = 0.6·similarity + 0.25·outcomeScore + 0.15·recency (spec §10). */
export function rankScore(similarity: number, outcome: RecoveryOutcome, ageMs: number): number {
  const w = DEFAULTS.memory.rankWeights;
  const recency = Math.pow(0.5, Math.max(0, ageMs) / (RECENCY_HALF_LIFE_DAYS * 86_400_000));
  return w.similarity * similarity + w.outcome * OUTCOME_SCORE[outcome] + w.recency * recency;
}

/**
 * Local cosine search over the Mongo `IncidentMemory` mirror. Used ONLY when Hindsight is
 * unreachable; every match is labelled `local-fallback`.
 */
export class LocalFallbackMemoryStore implements MemoryStore {
  readonly backend = 'local-fallback' as const;

  constructor(
    private readonly mirror: MemoryMirrorRepo,
    private readonly embeddings: EmbeddingProvider,
    private readonly opts: { minSimilarity?: number; clock?: Clock } = {},
  ) {}

  /** The engine always mirrors; nothing extra to store locally. */
  async retain(_input: RetainInput, _content: string): Promise<void> {}

  async recall(q: RecallQuery): Promise<RecallHit[]> {
    const now = (this.opts.clock ?? systemClock).now();
    const min = this.opts.minSimilarity ?? DEFAULTS.memory.minSimilarity;
    const qv = await this.embeddings.embed(q.query);
    const records = await this.mirror.findByApplication(q.applicationId);
    const scored = records
      .map((r) => {
        const similarity = r.embedding?.length ? cosineSimilarity(qv, r.embedding) : 0;
        const score = rankScore(similarity, r.outcome, now - Date.parse(r.createdAt));
        return { r, similarity, score };
      })
      .filter((x) => x.similarity >= min)
      .sort((a, b) => b.score - a.score)
      .slice(0, q.topK);
    return scored.map(({ r, similarity }, i) => ({
      memoryId: r.id,
      backend: 'local-fallback',
      text: r.content,
      type: null,
      incidentId: r.incidentId,
      incidentNumber: r.incidentNumber,
      actionId: r.recoveryAction,
      outcome: r.outcome,
      label: OUTCOME_LABEL[r.outcome],
      similarity: Math.round(similarity * 1000) / 1000,
      rank: i,
      occurredAt: r.createdAt,
      category: r.category,
    }));
  }

  /** Deterministic runbook summary from the mirror (labelled local-fallback). */
  async reflect(app: AppRef): Promise<LearnedRunbook> {
    const records = await this.mirror.findByApplication(app.applicationId);
    return {
      applicationId: app.applicationId,
      applicationName: app.applicationName,
      bankId: hindsightBankId(app.applicationId),
      backend: 'local-fallback',
      text: summariseRunbook(app.applicationName, records),
      basedOnCount: records.length,
      generatedAt: new Date((this.opts.clock ?? systemClock).now()).toISOString(),
    };
  }

  async isReachable(): Promise<boolean> {
    return true;
  }
}

export function summariseRunbook(appName: string, records: readonly MemoryMirrorRecord[]): string {
  if (!records.length) return `No incidents have been retained for ${appName} yet.`;
  const byCat = new Map<string, MemoryMirrorRecord[]>();
  for (const r of records) byCat.set(r.category, [...(byCat.get(r.category) ?? []), r]);
  const lines = [
    `Learned runbook for ${appName} (local fallback summary of ${records.length} incident(s)):`,
  ];
  for (const [cat, rs] of [...byCat].sort((a, b) => b[1].length - a[1].length)) {
    const actions = new Map<string, { s: number; f: number }>();
    for (const r of rs) {
      if (!r.recoveryAction) continue;
      const a = actions.get(r.recoveryAction) ?? { s: 0, f: 0 };
      if (r.outcome === 'SUCCESS') a.s++;
      else if (r.outcome === 'FAILED') a.f++;
      actions.set(r.recoveryAction, a);
    }
    const latest = [...rs].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    const cause = latest?.confirmedRootCause ?? latest?.rootCause ?? 'unknown';
    const parts = [...actions].map(
      ([id, a]) => `${id} worked ${a.s}/${a.s + a.f}${a.f && !a.s ? ' (avoid)' : ''}`,
    );
    lines.push(
      `- ${cat} (${rs.length}x): latest root cause "${cause}". ${parts.length ? parts.join('; ') : 'No recovery action recorded'}.`,
    );
  }
  return lines.join('\n');
}

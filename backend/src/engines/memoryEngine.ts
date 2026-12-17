import {
  DEFAULTS,
  hindsightBankId,
  type ActionId,
  type Category,
  type LearnedRunbook,
  type MemoryBackend,
  type MemoryMatch,
  type MemoryRecall,
} from '@phoenix/shared';
import type { EmbeddingProvider } from '../integrations/embeddings/hashEmbedding';
import { isSuspicious, localRedactor } from '../integrations/ai/redaction';
import { systemClock, type Clock, type InvestigationContext, type Redactor } from '../integrations/ai/types';
import { buildRetainContent, signatureText } from '../integrations/memory/content';
import type {
  AppRef,
  MemoryMirrorRepo,
  MemoryStore,
  RecallHit,
  RetainInput,
  RetainJob,
  RetainQueue,
} from '../integrations/memory/types';

export interface MemoryEngineDeps {
  /** Hindsight store; null when HINDSIGHT_URL is not configured. */
  hindsight: MemoryStore | null;
  /** Local cosine store over the Mongo mirror (labelled fallback). */
  fallback: MemoryStore;
  mirror: MemoryMirrorRepo;
  embeddings: EmbeddingProvider;
  queue?: RetainQueue;
  redactor?: Redactor;
  clock?: Clock;
  topK?: number;
  logger?: { warn(obj: object, msg?: string): void };
}

export interface RecallParams {
  applicationId: string;
  category: Category;
  query: string;
  allowedActions: readonly ActionId[];
  /** Action preconditions (from the action registry). Defaults to "hold". */
  preconditionsHold?: (actionId: ActionId) => boolean;
}

export interface RetainResult {
  backend: MemoryBackend;
  queued: boolean;
  reason: string | null;
  mirrorId: string;
}

/** Normalised first error line: stable across ids, numbers and timestamps. */
export function errorSignatureFromLogs(logs: InvestigationContext['logs']): string {
  const first =
    logs.find((l) => (l.level === 'error' || l.level === 'fatal') && !l.suspicious && !isSuspicious(l.message)) ??
    logs.find((l) => !l.suspicious && !isSuspicious(l.message));
  if (!first) return 'no error logs';
  return first.message
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>')
    .replace(/\b[0-9a-f]{16,}\b/gi, '<id>')
    .replace(/\d+/g, 'N')
    .slice(0, 200);
}

/** Recall query: category + error signature + key log lines + metric pattern + deploy context (spec §10). */
export function buildRecallQuery(ctx: InvestigationContext, category: Category, redactor: Redactor = localRedactor): string {
  const keyLines = ctx.logs
    .filter((l) => (l.level === 'error' || l.level === 'fatal') && !l.suspicious && !isSuspicious(l.message))
    .slice(-3)
    .map((l) => l.message.slice(0, 200));
  const peak = (f: (m: InvestigationContext['metrics'][number]) => number | null) =>
    ctx.metrics.reduce((a, m) => Math.max(a, f(m) ?? 0), 0);
  const metricPattern = ctx.metrics.length
    ? `error rate ${peak((m) => m.errorRate).toFixed(0)}%, latency ${Math.round(peak((m) => m.responseTime))}ms, cpu ${peak((m) => m.cpuUsage).toFixed(0)}%, memory ${peak((m) => m.memoryUsage).toFixed(0)}%`
    : 'no metrics';
  const deploy = [...ctx.deployments].sort((a, b) => b.deployedAt.localeCompare(a.deployedAt))[0];
  const text = [
    signatureText({ category, problem: ctx.incident.title, errorSignature: errorSignatureFromLogs(ctx.logs), keyLogLines: keyLines }),
    `Metrics: ${metricPattern}`,
    deploy ? `Recent deploy ${deploy.previousVersion ?? '?'} -> ${deploy.version} (${deploy.status})` : 'No recent deploy',
    'Which recovery actions worked or failed for this kind of incident?',
  ].join('\n');
  return redactor.redact(text).text.slice(0, 2000);
}

/**
 * Hindsight-first memory with a labelled local fallback (spec §10). Mirrors every retain to Mongo,
 * queues failed retains for replay and decides which recalled fixes are recommendable.
 */
export class MemoryEngine {
  private readonly runbooks = new Map<string, LearnedRunbook>();
  private readonly redactor: Redactor;
  private readonly clock: Clock;

  constructor(private readonly deps: MemoryEngineDeps) {
    this.redactor = deps.redactor ?? localRedactor;
    this.clock = deps.clock ?? systemClock;
  }

  get configuredBackend(): MemoryBackend {
    return this.deps.hindsight ? 'hindsight' : 'local-fallback';
  }

  async recall(p: RecallParams): Promise<MemoryRecall> {
    const started = this.clock.now();
    const q = { applicationId: p.applicationId, query: p.query, category: p.category, topK: this.deps.topK ?? DEFAULTS.memory.topK };
    let hits: RecallHit[];
    let backend: MemoryBackend;
    let fallbackReason: string | null = null;
    if (this.deps.hindsight) {
      try {
        hits = await this.deps.hindsight.recall(q);
        backend = 'hindsight';
      } catch (err) {
        fallbackReason = `Hindsight unreachable: ${errMessage(err)}`;
        this.deps.logger?.warn({ reason: fallbackReason }, 'memory recall falling back to local cosine');
        hits = await this.deps.fallback.recall(q);
        backend = 'local-fallback';
      }
    } else {
      fallbackReason = 'Hindsight not configured (HINDSIGHT_URL unset)';
      hits = await this.deps.fallback.recall(q);
      backend = 'local-fallback';
    }
    return {
      backend,
      bankId: hindsightBankId(p.applicationId),
      query: p.query,
      matches: markRecommendable(hits, p.category, p.allowedActions, p.preconditionsHold),
      latencyMs: this.clock.now() - started,
      fallbackReason,
    };
  }

  /** Mirror to Mongo (always), then retain to Hindsight; on failure queue for replay. */
  async retain(input: RetainInput): Promise<RetainResult> {
    const content = buildRetainContent(input, this.redactor);
    const embedding = await this.deps.embeddings.embed(
      signatureText({ category: input.category, problem: input.problem, errorSignature: input.errorSignature, keyLogLines: input.keyLogLines }),
    );
    const mirrored = await this.deps.mirror.upsert({
      incidentId: input.incidentId,
      incidentNumber: input.incidentNumber,
      applicationId: input.applicationId,
      applicationName: input.applicationName,
      description: this.redactor.redact(input.problem).text,
      category: input.category,
      errorSignature: this.redactor.redact(input.errorSignature).text,
      rootCause: this.redactor.redact(input.rootCause).text,
      confirmedRootCause: input.confirmedRootCause ? this.redactor.redact(input.confirmedRootCause).text : null,
      evidenceSummary: this.redactor.redact(input.evidenceSummary).text,
      recoveryAction: input.actionId,
      outcome: input.outcome,
      executionStatus: input.executionStatus,
      verification: input.verification,
      resolutionTimeMs: input.resolutionTimeMs,
      embeddingModel: this.deps.embeddings.model,
      embeddingVersion: this.deps.embeddings.version,
      createdAt: new Date(Date.parse(input.occurredAt) || this.clock.now()).toISOString(),
      fingerprint: input.fingerprint,
      content,
      embedding,
      confidence: input.confidence,
    });
    const bankId = hindsightBankId(input.applicationId);
    if (!this.deps.hindsight) {
      return { backend: 'local-fallback', queued: false, reason: 'Hindsight not configured (HINDSIGHT_URL unset)', mirrorId: mirrored.id };
    }
    try {
      await this.deps.hindsight.retain(input, content);
      this.runbooks.delete(bankId);
      return { backend: 'hindsight', queued: false, reason: null, mirrorId: mirrored.id };
    } catch (err) {
      const reason = `Hindsight retain failed: ${errMessage(err)}`;
      let queued = false;
      if (this.deps.queue) {
        await this.deps.queue.enqueue({ bankId, input, content, reason });
        queued = true;
      }
      this.deps.logger?.warn({ reason, queued }, 'memory retain deferred');
      return { backend: 'local-fallback', queued, reason, mirrorId: mirrored.id };
    }
  }

  /** Called by the durable queue worker. Throws while Hindsight is still unavailable (queue retries). */
  async replayRetain(job: RetainJob): Promise<void> {
    if (!this.deps.hindsight) throw new Error('Hindsight not configured');
    await this.deps.hindsight.retain(job.input, job.content);
    this.runbooks.delete(job.bankId);
  }

  /** Learned runbook per service: Hindsight REFLECT, cached until the next retain; local summary if down. */
  async learnedRunbook(app: AppRef, opts: { refresh?: boolean } = {}): Promise<LearnedRunbook> {
    const bankId = hindsightBankId(app.applicationId);
    const cached = this.runbooks.get(bankId);
    if (cached && !opts.refresh) return cached;
    let runbook: LearnedRunbook;
    if (this.deps.hindsight) {
      try {
        runbook = await this.deps.hindsight.reflect(app);
      } catch (err) {
        this.deps.logger?.warn({ reason: errMessage(err) }, 'reflect falling back to local summary');
        return this.deps.fallback.reflect(app); // not cached: retry Hindsight next time
      }
    } else {
      runbook = await this.deps.fallback.reflect(app);
    }
    this.runbooks.set(bankId, runbook);
    return runbook;
  }

  async status(): Promise<{ backend: MemoryBackend; hindsightReachable: boolean }> {
    if (!this.deps.hindsight) return { backend: 'local-fallback', hindsightReachable: false };
    const reachable = await this.deps.hindsight.isReachable().catch(() => false);
    return { backend: reachable ? 'hindsight' : 'local-fallback', hindsightReachable: reachable };
  }
}

/**
 * A recalled fix is recommendable only if it is a SUCCESSFUL_FIX for the same category, the action is
 * currently permitted, its preconditions hold, and recalled failures of that action do not outnumber
 * its successes. FAILED_FIX is never recommendable (spec §10).
 */
export function markRecommendable(
  hits: readonly RecallHit[],
  category: Category,
  allowedActions: readonly ActionId[],
  preconditionsHold: (actionId: ActionId) => boolean = () => true,
): MemoryMatch[] {
  const allowed = new Set(allowedActions);
  const tally = new Map<ActionId, { s: number; f: number }>();
  for (const h of hits) {
    if (!h.actionId || h.category !== category) continue;
    const t = tally.get(h.actionId) ?? { s: 0, f: 0 };
    if (h.label === 'SUCCESSFUL_FIX') t.s++;
    if (h.label === 'FAILED_FIX') t.f++;
    tally.set(h.actionId, t);
  }
  return hits.map(({ category: hitCategory, ...m }) => {
    const t = m.actionId ? tally.get(m.actionId) : undefined;
    const recommendable =
      m.label === 'SUCCESSFUL_FIX' &&
      hitCategory === category &&
      m.actionId !== null &&
      allowed.has(m.actionId) &&
      preconditionsHold(m.actionId) &&
      (t ? t.s >= t.f : true);
    return { ...m, recommendable };
  });
}

function errMessage(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).slice(0, 200);
}

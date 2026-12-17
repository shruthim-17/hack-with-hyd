import { HindsightClient } from '@vectorize-io/hindsight-client';
import { DEFAULTS, hindsightBankId, type LearnedRunbook } from '@phoenix/shared';
import { CircuitBreaker, withTimeout } from '../ai/circuitBreaker';
import { systemClock, type Clock } from '../ai/types';
import {
  buildRetainMetadata,
  buildRetainTags,
  contextLabel,
  labelFromMetadata,
  labelFromTags,
  OUTCOME_LABEL,
  type StructuredLabel,
} from './content';
import type {
  AppRef,
  MemoryMirrorRepo,
  MemoryStore,
  RecallHit,
  RecallQuery,
  RetainInput,
} from './types';

type Budget = 'low' | 'mid' | 'high';

/** Structural subset of `HindsightClient` we use (tests inject an in-memory fake). */
export interface HindsightClientPort {
  getVersion(options?: { signal?: AbortSignal }): Promise<unknown>;
  createBank(
    bankId: string,
    options?: { name?: string; mission?: string; signal?: AbortSignal },
  ): Promise<unknown>;
  retain(
    bankId: string,
    content: string,
    options?: {
      timestamp?: Date | string;
      context?: string;
      metadata?: Record<string, string>;
      documentId?: string;
      async?: boolean;
      tags?: string[];
      signal?: AbortSignal;
    },
  ): Promise<unknown>;
  recall(
    bankId: string,
    query: string,
    options?: {
      types?: string[];
      maxTokens?: number;
      budget?: Budget;
      tags?: string[];
      signal?: AbortSignal;
    },
  ): Promise<{
    results: Array<{
      id: string;
      text: string;
      type?: string | null;
      context?: string | null;
      occurred_start?: string | null;
      mentioned_at?: string | null;
      document_id?: string | null;
      metadata?: Record<string, string> | null;
      tags?: string[] | null;
    }>;
  }>;
  reflect(
    bankId: string,
    query: string,
    options?: { budget?: Budget; context?: string; signal?: AbortSignal },
  ): Promise<{ text: string; based_on?: { memories?: unknown[] | null } | null }>;
}

export class HindsightUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HindsightUnavailableError';
  }
}

export interface HindsightStoreOptions {
  timeoutMs?: number;
  breaker?: CircuitBreaker;
  clock?: Clock;
  /** Used to label recalled facts that carry a document_id but no metadata. */
  mirror?: MemoryMirrorRepo;
  /** Reachability probe cache. */
  probeTtlMs?: number;
}

const toIso = (v: string | null | undefined): string | null => {
  if (!v) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

/** Primary memory: Hindsight retain / recall / reflect, one bank per monitored application (spec §10). */
export class HindsightMemoryStore implements MemoryStore {
  readonly backend = 'hindsight' as const;
  readonly breaker: CircuitBreaker;
  private readonly banks = new Set<string>();
  private readonly timeoutMs: number;
  private readonly clock: Clock;
  private probe: { at: number; ok: boolean } | null = null;

  constructor(
    private readonly client: HindsightClientPort,
    private readonly opts: HindsightStoreOptions = {},
  ) {
    this.timeoutMs = opts.timeoutMs ?? DEFAULTS.memory.hindsightTimeoutMs;
    this.clock = opts.clock ?? systemClock;
    this.breaker =
      opts.breaker ??
      new CircuitBreaker({ failureThreshold: 3, cooldownMs: 30_000, clock: this.clock });
  }

  static create(
    opts: { baseUrl: string; apiKey?: string } & HindsightStoreOptions,
  ): HindsightMemoryStore {
    const client = new HindsightClient({
      baseUrl: opts.baseUrl,
      apiKey: opts.apiKey,
      userAgent: 'phoenix-ai',
    });
    return new HindsightMemoryStore(client as unknown as HindsightClientPort, opts);
  }

  /** Every call: breaker check → 8s timeout → breaker bookkeeping. Errors become HindsightUnavailableError. */
  private async call<T>(label: string, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (!this.breaker.canRequest())
      throw new HindsightUnavailableError('Hindsight circuit breaker open');
    try {
      const out = await withTimeout(this.timeoutMs, fn, `Hindsight ${label}`);
      this.breaker.recordSuccess();
      return out;
    } catch (err) {
      this.breaker.recordFailure();
      const msg = err instanceof Error ? err.message : String(err);
      throw new HindsightUnavailableError(
        `Hindsight ${label} failed: ${msg.replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]').slice(0, 200)}`,
      );
    }
  }

  async ensureBank(app: AppRef): Promise<string> {
    const bankId = hindsightBankId(app.applicationId);
    if (this.banks.has(bankId)) return bankId;
    await this.call('createBank', (signal) =>
      this.client.createBank(bankId, {
        name: `Phoenix: ${app.applicationName}`,
        mission: `Remember incidents, root causes and which recovery actions worked or failed for ${app.applicationName}.`,
        signal,
      }),
    );
    this.banks.add(bankId);
    return bankId;
  }

  async retain(input: RetainInput, content: string): Promise<void> {
    const bankId = await this.ensureBank(input);
    await this.call('retain', (signal) =>
      this.client.retain(bankId, content, {
        timestamp: input.occurredAt,
        context: `Phoenix incident ${input.incidentNumber}: ${input.category} ${input.outcome}`,
        metadata: buildRetainMetadata(input),
        documentId: input.incidentId,
        tags: buildRetainTags(input),
        async: true,
        signal,
      }),
    );
  }

  async recall(q: RecallQuery): Promise<RecallHit[]> {
    const bankId = hindsightBankId(q.applicationId);
    const res = await this.call('recall', (signal) =>
      this.client.recall(bankId, q.query, {
        budget: DEFAULTS.memory.recallBudget,
        maxTokens: DEFAULTS.memory.recallMaxTokens,
        types: ['world', 'experience', 'observation'],
        signal,
      }),
    );
    const results = res.results ?? [];
    // Facts lacking metadata but carrying a document_id are labelled from the Mongo mirror (structured).
    const needDocs = results
      .filter((r) => !labelFromMetadata(r.metadata) && r.document_id)
      .map((r) => r.document_id as string);
    const mirrorById = new Map<string, StructuredLabel>();
    if (needDocs.length && this.opts.mirror) {
      for (const rec of await this.opts.mirror.findByIncidentIds([...new Set(needDocs)])) {
        mirrorById.set(rec.incidentId, {
          incidentId: rec.incidentId,
          incidentNumber: rec.incidentNumber,
          actionId: rec.recoveryAction,
          outcome: rec.outcome,
          category: rec.category,
          label: OUTCOME_LABEL[rec.outcome],
        });
      }
    }

    const hits: RecallHit[] = [];
    const seenIncidents = new Set<string>();
    for (const r of results) {
      let lbl: StructuredLabel = labelFromMetadata(r.metadata) ?? contextLabel();
      if (lbl.label === 'CONTEXT' && r.document_id && mirrorById.has(r.document_id))
        lbl = mirrorById.get(r.document_id) as StructuredLabel;
      if (lbl.label === 'CONTEXT') {
        const t = labelFromTags(r.tags);
        if (t) lbl = { ...lbl, ...t, incidentId: lbl.incidentId ?? null };
      }
      // One match per past incident (best-ranked fact), plus untied context facts.
      const key = lbl.incidentId ?? r.document_id ?? null;
      if (key && lbl.label !== 'CONTEXT') {
        if (seenIncidents.has(key)) continue;
        seenIncidents.add(key);
      }
      hits.push({
        memoryId: r.id,
        backend: 'hindsight',
        text: r.text,
        type: r.type ?? null,
        incidentId: lbl.incidentId,
        incidentNumber: lbl.incidentNumber,
        actionId: lbl.actionId,
        outcome: lbl.outcome,
        label: lbl.label,
        similarity: null,
        rank: hits.length,
        occurredAt: toIso(r.occurred_start ?? r.mentioned_at),
        category: lbl.category,
      });
      if (hits.length >= q.topK) break;
    }
    return hits;
  }

  async reflect(app: AppRef): Promise<LearnedRunbook> {
    const bankId = await this.ensureBank(app);
    const res = await this.call('reflect', (signal) =>
      this.client.reflect(
        bankId,
        `What have we learned about failures of ${app.applicationName} and which recovery actions work? Write a concise runbook: common failure categories, root causes, actions that succeeded, actions that failed and must be avoided.`,
        { budget: DEFAULTS.memory.reflectBudget, signal },
      ),
    );
    return {
      applicationId: app.applicationId,
      applicationName: app.applicationName,
      bankId,
      backend: 'hindsight',
      text: res.text,
      basedOnCount: res.based_on?.memories?.length ?? 0,
      generatedAt: new Date(this.clock.now()).toISOString(),
    };
  }

  async isReachable(): Promise<boolean> {
    const ttl = this.opts.probeTtlMs ?? 15_000;
    if (this.probe && this.clock.now() - this.probe.at < ttl) return this.probe.ok;
    try {
      await this.call('getVersion', (signal) => this.client.getVersion({ signal }));
      this.probe = { at: this.clock.now(), ok: true };
      return true;
    } catch {
      this.probe = { at: this.clock.now(), ok: false };
      return false;
    }
  }
}

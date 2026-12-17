import type { HindsightClientPort } from '../../../src/integrations/memory/hindsightStore';
import type { MemoryMirrorRecord, MemoryMirrorRepo, RetainInput, RetainJob, RetainQueue } from '../../../src/integrations/memory/types';
import { APP_ID, hex } from '../ai/fixtures';

/** In-memory Hindsight fake (no network). Recall returns retained docs in insertion order. */
export class FakeHindsight implements HindsightClientPort {
  down = false;
  hang = false;
  banks = new Map<string, { name?: string; mission?: string }>();
  docs = new Map<string, Map<string, { content: string; metadata?: Record<string, string>; tags?: string[]; timestamp?: string }>>();
  calls = { createBank: 0, retain: 0, recall: 0, reflect: 0 };
  /** Extra non-Phoenix facts returned by recall. */
  extra: Array<{ id: string; text: string }> = [];

  private async gate(): Promise<void> {
    if (this.hang) await new Promise(() => {});
    if (this.down) throw new Error('connect ECONNREFUSED 127.0.0.1:8888');
  }
  async getVersion() {
    await this.gate();
    return { api_version: '0.4.0' };
  }
  async createBank(bankId: string, options?: { name?: string; mission?: string }) {
    this.calls.createBank++;
    await this.gate();
    this.banks.set(bankId, { name: options?.name, mission: options?.mission });
    return {};
  }
  async retain(bankId: string, content: string, options?: { metadata?: Record<string, string>; documentId?: string; tags?: string[]; timestamp?: Date | string }) {
    this.calls.retain++;
    await this.gate();
    const bank = this.docs.get(bankId) ?? new Map();
    bank.set(options?.documentId ?? `doc-${bank.size}`, { content, metadata: options?.metadata, tags: options?.tags, timestamp: String(options?.timestamp ?? '') });
    this.docs.set(bankId, bank);
    return { success: true };
  }
  async recall(bankId: string, _query: string) {
    this.calls.recall++;
    await this.gate();
    const bank = this.docs.get(bankId) ?? new Map();
    return {
      results: [
        ...[...bank].map(([docId, d], i) => ({
          id: `hs-mem-${i}`,
          text: d.content,
          type: 'experience',
          document_id: docId,
          metadata: d.metadata,
          tags: d.tags,
          occurred_start: d.timestamp,
        })),
        ...this.extra.map((e) => ({ ...e, type: 'world', metadata: null })),
      ],
    };
  }
  async reflect(bankId: string) {
    this.calls.reflect++;
    await this.gate();
    const n = this.docs.get(bankId)?.size ?? 0;
    return { text: `Runbook: rollback after bad deploys worked (${n} incidents).`, based_on: { memories: new Array(n).fill({}) } };
  }
}

export class InMemoryMirror implements MemoryMirrorRepo {
  records = new Map<string, MemoryMirrorRecord & { id: string }>();
  private n = 500;
  async upsert(record: MemoryMirrorRecord) {
    const existing = this.records.get(record.incidentId);
    const saved = { ...record, id: existing?.id ?? hex(this.n++) };
    this.records.set(record.incidentId, saved);
    return saved;
  }
  async findByApplication(applicationId: string) {
    return [...this.records.values()].filter((r) => r.applicationId === applicationId);
  }
  async findByIncidentIds(ids: string[]) {
    return ids.map((id) => this.records.get(id)).filter((r): r is MemoryMirrorRecord & { id: string } => Boolean(r));
  }
}

export class ArrayQueue implements RetainQueue {
  jobs: RetainJob[] = [];
  async enqueue(job: RetainJob) {
    this.jobs.push(job);
  }
}

export function retainInput(over: Partial<RetainInput> = {}): RetainInput {
  return {
    applicationId: APP_ID,
    applicationName: 'shopnest-checkout-api',
    incidentId: hex(7001),
    incidentNumber: 'INC-0007',
    fingerprint: 'shopnest-checkout-api:DATABASE:mongo-timeout',
    category: 'DATABASE',
    problem: 'Checkout API error rate 58% after deploy v2.2.4',
    errorSignature: 'MongoServerSelectionError: Server selection timed out after N ms connecting to orders-db-N.internal:N',
    rootCause: 'Deploy v2.2.4 pointed the orders repository at a wrong DB host',
    confirmedRootCause: null,
    evidenceSummary: '3 error logs, error rate 58%, deploy v2.2.4 12s before failure',
    keyLogLines: [
      'MongoServerSelectionError: Server selection timed out after 5000 ms connecting to orders-db-0.internal:27017',
      'connection pool exhausted: 0/10 available, acquire timeout 3000ms',
    ],
    actionId: 'ROLLBACK_DEPLOYMENT',
    approvalDecision: 'APPROVED by devops@shopnest.io',
    outcome: 'SUCCESS',
    executionStatus: 'SUCCEEDED',
    verification: {
      before: { responseTime: 5100, errorRate: 58, cpuUsage: 35, memoryUsage: 50, status: 'unhealthy' },
      after: { responseTime: 190, errorRate: 0.3, cpuUsage: 30, memoryUsage: 49, status: 'healthy' },
    },
    resolutionTimeMs: 184_000,
    confidence: 0.81,
    occurredAt: '2026-12-02T14:11:00.000Z',
    ...over,
  };
}

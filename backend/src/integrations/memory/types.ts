import type {
  ActionId,
  Category,
  LearnedRunbook,
  MemoryBackend,
  MemoryMatch,
  MemoryRecord,
  MetricSnapshot,
  RecoveryOutcome,
} from '@phoenix/shared';

/** Everything Phoenix retains about a resolved or escalated incident (spec §10, §13). */
export interface RetainInput {
  applicationId: string;
  applicationName: string;
  incidentId: string;
  incidentNumber: string;
  fingerprint: string;
  category: Category;
  problem: string;
  errorSignature: string;
  rootCause: string;
  confirmedRootCause: string | null;
  evidenceSummary: string;
  keyLogLines: string[];
  actionId: ActionId | null;
  approvalDecision: string | null;
  outcome: RecoveryOutcome;
  executionStatus: string;
  verification: { before: MetricSnapshot | null; after: MetricSnapshot | null };
  resolutionTimeMs: number | null;
  confidence: number | null;
  occurredAt: string;
  /** Human feedback notes (spec §13), appended to the retained content. */
  feedbackNotes?: string | null;
}

/** A recalled memory before the engine decides `recommendable`. */
export type RecallHit = Omit<MemoryMatch, 'recommendable'> & { category: Category | null };

export interface RecallQuery {
  applicationId: string;
  query: string;
  category: Category;
  topK: number;
}

export interface AppRef {
  applicationId: string;
  applicationName: string;
}

/** Memory backend behind one interface: Hindsight (primary) or local cosine (fallback). */
export interface MemoryStore {
  readonly backend: MemoryBackend;
  retain(input: RetainInput, content: string): Promise<void>;
  recall(q: RecallQuery): Promise<RecallHit[]>;
  reflect(app: AppRef): Promise<LearnedRunbook>;
  isReachable(): Promise<boolean>;
}

/** Mongo `IncidentMemory` mirror record (statistics + local fallback). */
export type MemoryMirrorRecord = Omit<MemoryRecord, 'id'> & {
  id?: string;
  fingerprint: string;
  content: string;
  embedding: number[];
  confidence: number | null;
};

/** Port: backend-core implements this over the `IncidentMemory` Mongoose model. Upsert keyed by incidentId. */
export interface MemoryMirrorRepo {
  upsert(record: MemoryMirrorRecord): Promise<MemoryMirrorRecord & { id: string }>;
  findByApplication(applicationId: string): Promise<Array<MemoryMirrorRecord & { id: string }>>;
  findByIncidentIds(incidentIds: string[]): Promise<Array<MemoryMirrorRecord & { id: string }>>;
}

export interface RetainJob {
  bankId: string;
  input: RetainInput;
  content: string;
  reason: string;
}

/** Port: durable job queue; failed Hindsight retains are replayed via `MemoryEngine.replayRetain`. */
export interface RetainQueue {
  enqueue(job: RetainJob): Promise<void>;
}

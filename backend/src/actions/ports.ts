/**
 * Injected ports for the self-healing, verification and incident engines (spec §3.2).
 * Production implementations (Mongo repos, HMAC control client, Socket.IO bus) are wired by the
 * lead. Every repo method is designed as an atomic single-document operation: local Mongo has no
 * replica set, so no transactions are used anywhere.
 */
import type {
  ActionId,
  Approval,
  ApprovalStatus,
  DomainEventName,
  ExecutionStatus,
  FaultScenario,
  Incident,
  IncidentStatus,
  LifecycleStage,
  MetricSnapshot,
  RecoveryAction,
} from '@phoenix/shared';

// ---------------------------------------------------------------- time

export interface Clock {
  now(): Date;
}
/** Resolves after `ms`; rejects early with an AbortError if `signal` aborts. */
export type Sleep = (ms: number, signal?: AbortSignal) => Promise<void>;

export const systemClock: Clock = { now: () => new Date() };

export const realSleep: Sleep = (ms, signal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason instanceof Error ? signal.reason : new Error('Aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason instanceof Error ? signal.reason : new Error('Aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });

// ---------------------------------------------------------------- demo app control (HMAC, sandbox only)

/** Snapshot of `GET /control/state` on the demo app. */
export interface DemoControlState {
  healthy: boolean;
  activeFaults: FaultScenario[];
  currentVersion: string;
  /** Last known-good release to roll back to, if any. */
  previousVersion: string | null;
  /** True when a last known-good config snapshot exists. */
  configSnapshotAvailable: boolean;
  workerHealthy: boolean;
}

export interface ControlResult {
  ok: boolean;
  message: string;
  state?: DemoControlState;
}

/**
 * The ONLY way Phoenix touches the demo app. The lead implements it with the HMAC-signed control
 * API (spec §4.3, §17). No shell, no Docker socket.
 */
export interface DemoControlClient {
  restart(applicationId: string, signal: AbortSignal): Promise<ControlResult>;
  rollback(
    applicationId: string,
    targetVersion: string | null,
    signal: AbortSignal,
  ): Promise<ControlResult>;
  restoreConfig(applicationId: string, signal: AbortSignal): Promise<ControlResult>;
  restartWorker(applicationId: string, signal: AbortSignal): Promise<ControlResult>;
  getState(applicationId: string, signal?: AbortSignal): Promise<DemoControlState>;
}

// ---------------------------------------------------------------- persistence

/** Atomic lock with TTL (e.g. `findOneAndUpdate({_id:key, $or:[{expiresAt<now},{owner}]}, upsert)`). */
export interface LockRepo {
  /** Returns true if `owner` now holds `key` until `now + ttlMs`. Must be atomic. */
  acquire(key: string, owner: string, ttlMs: number, now: Date): Promise<boolean>;
  /** Releases only if still held by `owner`. */
  release(key: string, owner: string): Promise<void>;
}

export type NewRecoveryAction = Omit<RecoveryAction, 'id'>;
export type RecoveryActionPatch = Partial<
  Pick<RecoveryAction, 'status' | 'startedAt' | 'finishedAt' | 'error' | 'verification'>
>;

/** RecoveryAction store with a UNIQUE index on `idempotencyKey` = `(incidentId, actionId, attempt)`. */
export interface ExecutionRepo {
  /** Inserts; returns `null` (never throws) when the idempotency key already exists. */
  create(record: NewRecoveryAction): Promise<RecoveryAction | null>;
  update(id: string, patch: RecoveryActionPatch): Promise<RecoveryAction | null>;
  findById(id: string): Promise<RecoveryAction | null>;
  listByIncident(incidentId: string): Promise<RecoveryAction[]>;
}

export type NewApproval = Omit<Approval, 'id'>;
export interface ApprovalDecisionPatch {
  status: Exclude<ApprovalStatus, 'PENDING'>;
  decidedBy: string | null;
  decisionReason: string | null;
  decidedAt: string;
}

export interface ApprovalRepo {
  create(approval: NewApproval): Promise<Approval>;
  findById(id: string): Promise<Approval | null>;
  /** Atomic compare-and-set: applies `patch` only if the current status is still PENDING. */
  decideIfPending(id: string, patch: ApprovalDecisionPatch): Promise<Approval | null>;
  listPendingExpiredBefore(now: Date): Promise<Approval[]>;
}

/** Subset of Incident the engines need. */
export type IncidentState = Pick<
  Incident,
  | 'id'
  | 'number'
  | 'applicationId'
  | 'applicationName'
  | 'status'
  | 'category'
  | 'severity'
  | 'resolvedAt'
  | 'closedAt'
>;

export interface IncidentStatusPatch {
  resolvedAt?: string;
  closedAt?: string;
}

export interface IncidentRepo {
  findById(id: string): Promise<IncidentState | null>;
  /** Atomic CAS: `findOneAndUpdate({_id:id, status:from}, {status:to, ...patch})`. `null` if `from` no longer matches. */
  updateStatusIfCurrent(
    id: string,
    from: IncidentStatus,
    to: IncidentStatus,
    patch?: IncidentStatusPatch,
  ): Promise<IncidentState | null>;
  /** `$addToSet` the recovery action id onto `recoveryAttemptIds`. */
  addRecoveryAttempt(id: string, recoveryActionId: string): Promise<void>;
}

// ---------------------------------------------------------------- side channels

export interface TimelineEntry {
  incidentId: string;
  stage: LifecycleStage;
  type: string;
  message: string;
  actor: string;
  data?: Record<string, unknown>;
}

/** Persists to IncidentTimeline (and audit) BEFORE the event bus broadcasts (spec §3.2). */
export interface TimelineSink {
  append(entry: TimelineEntry): Promise<void>;
}

export interface EventBus {
  emit(name: DomainEventName, payload: unknown): void | Promise<void>;
}

// ---------------------------------------------------------------- verification probes

/** One independent health sample (verification never trusts the healing handler's result). */
export interface HealthSample {
  healthOk: boolean;
  endpointAvailable: boolean;
  responseTime: number | null;
  errorRate: number | null;
  cpuUsage: number | null;
  memoryUsage: number | null;
  status: string;
}

/** Independent of DemoControlClient: hits /health + a business endpoint directly. */
export interface HealthProbe {
  sample(applicationId: string, signal?: AbortSignal): Promise<HealthSample>;
}

export const toSnapshot = (s: HealthSample): MetricSnapshot => ({
  responseTime: s.responseTime,
  errorRate: s.errorRate,
  cpuUsage: s.cpuUsage,
  memoryUsage: s.memoryUsage,
  status: s.status,
});

export interface AttemptSummary {
  actionId: ActionId;
  attempt: number;
  automatic: boolean;
  status: ExecutionStatus;
  verificationPassed: boolean | null;
  finishedAt: string | null;
}

export const summarizeAttempt = (r: RecoveryAction): AttemptSummary => ({
  actionId: r.actionId,
  attempt: r.attempt,
  automatic: r.automatic,
  status: r.status,
  verificationPassed: r.verification ? r.verification.passed : null,
  finishedAt: r.finishedAt,
});

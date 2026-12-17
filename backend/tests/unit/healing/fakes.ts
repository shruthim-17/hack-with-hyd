/** In-memory port implementations for unit tests ONLY. */
import type { Approval, DomainEventName, IncidentStatus, RecoveryAction } from '@phoenix/shared';
import type {
  ApprovalDecisionPatch,
  ApprovalRepo,
  Clock,
  ControlResult,
  DemoControlClient,
  DemoControlState,
  EventBus,
  ExecutionRepo,
  HealthProbe,
  HealthSample,
  IncidentRepo,
  IncidentState,
  IncidentStatusPatch,
  LockRepo,
  NewApproval,
  NewRecoveryAction,
  RecoveryActionPatch,
  Sleep,
  TimelineEntry,
  TimelineSink,
} from '../../../src/actions/ports';
import type { ActionContext } from '../../../src/actions/types';

let counter = 0;
export const newId = (): string => (++counter).toString(16).padStart(24, '0');

export class FakeClock implements Clock {
  constructor(public t = Date.parse('2026-12-17T10:00:00.000Z')) {}
  now(): Date {
    return new Date(this.t);
  }
  advance(ms: number): void {
    this.t += ms;
  }
}
export const fakeSleep =
  (clock: FakeClock): Sleep =>
  async (ms) => {
    clock.advance(ms);
  };

export class InMemoryLockRepo implements LockRepo {
  locks = new Map<string, { owner: string; expiresAt: number }>();
  async acquire(key: string, owner: string, ttlMs: number, now: Date): Promise<boolean> {
    const cur = this.locks.get(key);
    if (cur && cur.expiresAt > now.getTime() && cur.owner !== owner) return false;
    this.locks.set(key, { owner, expiresAt: now.getTime() + ttlMs });
    return true;
  }
  async release(key: string, owner: string): Promise<void> {
    if (this.locks.get(key)?.owner === owner) this.locks.delete(key);
  }
}

export class InMemoryExecutionRepo implements ExecutionRepo {
  rows: RecoveryAction[] = [];
  async create(record: NewRecoveryAction): Promise<RecoveryAction | null> {
    if (this.rows.some((r) => r.idempotencyKey === record.idempotencyKey)) return null;
    const row = { ...record, id: newId() };
    this.rows.push(row);
    return { ...row };
  }
  async update(id: string, patch: RecoveryActionPatch): Promise<RecoveryAction | null> {
    const i = this.rows.findIndex((r) => r.id === id);
    if (i < 0) return null;
    this.rows[i] = { ...this.rows[i]!, ...patch };
    return { ...this.rows[i]! };
  }
  async findById(id: string): Promise<RecoveryAction | null> {
    const r = this.rows.find((x) => x.id === id);
    return r ? { ...r } : null;
  }
  async listByIncident(incidentId: string): Promise<RecoveryAction[]> {
    return this.rows.filter((r) => r.incidentId === incidentId).map((r) => ({ ...r }));
  }
}

export class InMemoryApprovalRepo implements ApprovalRepo {
  rows: Approval[] = [];
  async create(a: NewApproval): Promise<Approval> {
    const row = { ...a, id: newId() };
    this.rows.push(row);
    return { ...row };
  }
  async findById(id: string): Promise<Approval | null> {
    const r = this.rows.find((x) => x.id === id);
    return r ? { ...r } : null;
  }
  async decideIfPending(id: string, patch: ApprovalDecisionPatch): Promise<Approval | null> {
    const i = this.rows.findIndex((r) => r.id === id && r.status === 'PENDING');
    if (i < 0) return null;
    this.rows[i] = { ...this.rows[i]!, ...patch };
    return { ...this.rows[i]! };
  }
  async listPendingExpiredBefore(now: Date): Promise<Approval[]> {
    return this.rows.filter((r) => r.status === 'PENDING' && Date.parse(r.expiresAt) <= now.getTime());
  }
}

export class InMemoryIncidentRepo implements IncidentRepo {
  rows = new Map<string, IncidentState & { recoveryAttemptIds: string[] }>();
  add(partial: Partial<IncidentState> = {}): IncidentState {
    const inc: IncidentState & { recoveryAttemptIds: string[] } = {
      id: newId(),
      number: 'INC-0042',
      applicationId: newId(),
      applicationName: 'shopnest-checkout',
      status: 'IDENTIFIED',
      category: 'DATABASE',
      severity: 'P1',
      resolvedAt: null,
      closedAt: null,
      recoveryAttemptIds: [],
      ...partial,
    };
    this.rows.set(inc.id, inc);
    return { ...inc };
  }
  async findById(id: string): Promise<IncidentState | null> {
    const r = this.rows.get(id);
    return r ? { ...r } : null;
  }
  async updateStatusIfCurrent(
    id: string,
    from: IncidentStatus,
    to: IncidentStatus,
    patch: IncidentStatusPatch = {},
  ): Promise<IncidentState | null> {
    const r = this.rows.get(id);
    if (!r || r.status !== from) return null;
    Object.assign(r, { status: to }, patch);
    return { ...r };
  }
  async addRecoveryAttempt(id: string, recoveryActionId: string): Promise<void> {
    const r = this.rows.get(id);
    if (r && !r.recoveryAttemptIds.includes(recoveryActionId)) r.recoveryAttemptIds.push(recoveryActionId);
  }
}

export class RecordingTimeline implements TimelineSink {
  entries: TimelineEntry[] = [];
  async append(entry: TimelineEntry): Promise<void> {
    this.entries.push(entry);
  }
}

export class RecordingBus implements EventBus {
  events: { name: DomainEventName; payload: unknown }[] = [];
  emit(name: DomainEventName, payload: unknown): void {
    this.events.push({ name, payload });
  }
  names(): DomainEventName[] {
    return this.events.map((e) => e.name);
  }
}

export class FakeControl implements DemoControlClient {
  calls: string[] = [];
  state: DemoControlState = {
    healthy: false,
    activeFaults: ['FAILED_DEPLOYMENT', 'DB_TIMEOUT'],
    currentVersion: 'v2.3.1',
    previousVersion: 'v2.3.0',
    configSnapshotAvailable: true,
    workerHealthy: true,
  };
  /** Optional override per method to simulate failures/hangs. */
  behaviour: Partial<Record<'restart' | 'rollback' | 'restoreConfig' | 'restartWorker', (signal: AbortSignal) => Promise<ControlResult>>> = {};

  private async run(
    name: 'restart' | 'rollback' | 'restoreConfig' | 'restartWorker',
    signal: AbortSignal,
  ): Promise<ControlResult> {
    this.calls.push(name);
    const b = this.behaviour[name];
    if (b) return b(signal);
    return { ok: true, message: `${name} accepted` };
  }
  restart(_app: string, signal: AbortSignal) {
    return this.run('restart', signal);
  }
  rollback(_app: string, target: string | null, signal: AbortSignal) {
    this.calls.push(`rollback-target:${target}`);
    return this.run('rollback', signal);
  }
  restoreConfig(_app: string, signal: AbortSignal) {
    return this.run('restoreConfig', signal);
  }
  restartWorker(_app: string, signal: AbortSignal) {
    return this.run('restartWorker', signal);
  }
  async getState(): Promise<DemoControlState> {
    this.calls.push('getState');
    return { ...this.state };
  }
}

export const HEALTHY: HealthSample = {
  healthOk: true,
  endpointAvailable: true,
  responseTime: 180,
  errorRate: 0,
  cpuUsage: 48,
  memoryUsage: 55,
  status: 'healthy',
};
export const UNHEALTHY: HealthSample = {
  healthOk: false,
  endpointAvailable: true,
  responseTime: 4500,
  errorRate: 35,
  cpuUsage: 92,
  memoryUsage: 70,
  status: 'unhealthy',
};

/** Returns the scripted samples in order, then repeats the last one. */
export class ScriptedProbe implements HealthProbe {
  calls = 0;
  constructor(private readonly script: (HealthSample | Error)[]) {}
  async sample(): Promise<HealthSample> {
    const s = this.script[Math.min(this.calls, this.script.length - 1)]!;
    this.calls++;
    if (s instanceof Error) throw s;
    return s;
  }
}

export const baseCtx = (over: Partial<ActionContext> = {}): ActionContext => ({
  incidentId: newId(),
  incidentNumber: 'INC-0042',
  applicationId: newId(),
  applicationName: 'shopnest-checkout',
  environment: 'demo',
  category: 'DATABASE',
  incidentStatus: 'IDENTIFIED',
  controlState: {
    healthy: false,
    activeFaults: ['FAILED_DEPLOYMENT', 'DB_TIMEOUT'],
    currentVersion: 'v2.3.1',
    previousVersion: 'v2.3.0',
    configSnapshotAvailable: true,
    workerHealthy: false,
  },
  priorAttempts: [],
  lastExecutedAt: {},
  now: new Date('2026-12-17T10:00:00.000Z'),
  ...over,
});

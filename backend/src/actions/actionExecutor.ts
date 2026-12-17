import {
  DEFAULTS,
  DOMAIN_EVENTS,
  type ActionId,
  type Approval,
  type PolicyDecision,
  type RecoveryAction,
} from '@phoenix/shared';
import type { ActionRegistry } from './actionRegistry';
import { HealingError } from './errors';
import {
  realSleep,
  systemClock,
  type Clock,
  type DemoControlClient,
  type EventBus,
  type ExecutionRepo,
  type IncidentRepo,
  type LockRepo,
  type Sleep,
  type TimelineSink,
} from './ports';
import type { ActionContext, HandlerResult } from './types';

/** How the execution was authorised. The executor re-checks both forms itself (defence in depth). */
export type ExecutionAuthorization =
  | { kind: 'automatic'; decision: PolicyDecision }
  | { kind: 'approval'; approval: Approval };

export interface ExecuteRequest {
  ctx: ActionContext;
  actionId: ActionId;
  attempt: number;
  authorization: ExecutionAuthorization;
  triggeredBy: string;
}

export type ExecuteOutcome =
  | { kind: 'EXECUTED'; recovery: RecoveryAction; result: HandlerResult }
  | { kind: 'FAILED'; recovery: RecoveryAction; error: string }
  | { kind: 'DUPLICATE'; recovery: RecoveryAction | null }
  | { kind: 'LOCKED'; reason: string };

export interface ActionExecutorDeps {
  registry: ActionRegistry;
  control: DemoControlClient;
  locks: LockRepo;
  executions: ExecutionRepo;
  incidents: IncidentRepo;
  timeline: TimelineSink;
  events: EventBus;
  clock?: Clock;
  sleep?: Sleep;
  random?: () => number;
  /** Unique id of this backend process (lock owner). */
  ownerId: string;
  lockTtlMs?: number;
}

export const idempotencyKeyFor = (incidentId: string, actionId: ActionId, attempt: number): string =>
  `${incidentId}:${actionId}:${attempt}`;
export const lockKeyFor = (applicationId: string): string => `heal:${applicationId}`;

class ActionTimeoutError extends Error {
  constructor(ms: number) {
    super(`Action timed out after ${ms}ms`);
    this.name = 'ActionTimeoutError';
  }
}

/**
 * Executes one allow-listed action: lock per application, idempotency key per
 * (incident, action, attempt), AbortController timeout, RecoveryAction record and events.
 */
export class ActionExecutor {
  private readonly clock: Clock;
  private readonly sleep: Sleep;
  private readonly random: () => number;
  private readonly lockTtlMs: number;

  constructor(private readonly deps: ActionExecutorDeps) {
    this.clock = deps.clock ?? systemClock;
    this.sleep = deps.sleep ?? realSleep;
    this.random = deps.random ?? Math.random;
    this.lockTtlMs = deps.lockTtlMs ?? DEFAULTS.healing.lockTtlMs;
  }

  private assertAuthorized(req: ExecuteRequest): void {
    const { authorization: auth, actionId, ctx } = req;
    if (auth.kind === 'automatic') {
      const d = auth.decision;
      if (d.actionId !== actionId || !d.allowed || d.requiresApproval || d.mode !== 'AUTOMATIC') {
        throw new HealingError('POLICY_DENIED', `${actionId} is not permitted for automatic execution`, {
          reasons: d.reasons,
        });
      }
      return;
    }
    const a = auth.approval;
    if (a.actionId !== actionId || a.incidentId !== ctx.incidentId) {
      throw new HealingError('POLICY_DENIED', 'Approval does not match this incident/action');
    }
    if (a.status === 'EXPIRED') throw new HealingError('APPROVAL_EXPIRED', 'Approval has expired');
    if (a.status !== 'APPROVED') {
      throw new HealingError('POLICY_DENIED', `Approval is ${a.status}; action cannot execute`);
    }
  }

  async execute(req: ExecuteRequest): Promise<ExecuteOutcome> {
    const { ctx, actionId, attempt, authorization } = req;
    this.assertAuthorized(req);
    const action = this.deps.registry.get(actionId);
    if (action.mode === 'MANUAL_ONLY') {
      throw new HealingError('POLICY_DENIED', `${actionId} is MANUAL_ONLY`);
    }
    const approvalId = authorization.kind === 'approval' ? authorization.approval.id : null;
    const key = idempotencyKeyFor(ctx.incidentId, actionId, attempt);

    if (approvalId) {
      const prior = await this.deps.executions.listByIncident(ctx.incidentId);
      const used = prior.find((r) => r.approvalId === approvalId);
      if (used) return { kind: 'DUPLICATE', recovery: used };
    }

    const lockKey = lockKeyFor(ctx.applicationId);
    // Owner is unique per execution so two executions in the same process still exclude each other.
    const lockOwner = `${this.deps.ownerId}:${key}`;
    const acquired = await this.deps.locks.acquire(lockKey, lockOwner, this.lockTtlMs, this.clock.now());
    if (!acquired) {
      return { kind: 'LOCKED', reason: `Another recovery action is running on ${ctx.applicationName}` };
    }

    try {
      const created = await this.deps.executions.create({
        incidentId: ctx.incidentId,
        actionId,
        attempt,
        idempotencyKey: key,
        status: 'PENDING',
        automatic: authorization.kind === 'automatic',
        triggeredBy: req.triggeredBy,
        approvalId,
        startedAt: null,
        finishedAt: null,
        error: null,
        verification: null,
      });
      if (!created) {
        const prior = await this.deps.executions.listByIncident(ctx.incidentId);
        return { kind: 'DUPLICATE', recovery: prior.find((r) => r.idempotencyKey === key) ?? null };
      }
      await this.deps.incidents.addRecoveryAttempt(ctx.incidentId, created.id);

      const running = await this.mustUpdate(created.id, {
        status: 'RUNNING',
        startedAt: this.clock.now().toISOString(),
      });
      await this.deps.timeline.append({
        incidentId: ctx.incidentId,
        stage: 'EXECUTE',
        type: 'recovery.started',
        message: `${action.name} started (attempt ${attempt}, ${running.automatic ? 'automatic' : 'approved'})`,
        actor: req.triggeredBy,
        data: { recoveryActionId: running.id, actionId, attempt, approvalId },
      });
      await this.deps.events.emit(DOMAIN_EVENTS.RECOVERY_STARTED, running);

      try {
        const result = await this.runWithTimeout(ctx, actionId, action.timeoutMs);
        const done = await this.mustUpdate(created.id, {
          status: 'SUCCEEDED',
          finishedAt: this.clock.now().toISOString(),
        });
        await this.deps.timeline.append({
          incidentId: ctx.incidentId,
          stage: 'EXECUTE',
          type: 'recovery.executed',
          message: `${action.name} executed: ${result.message}. Awaiting independent verification.`,
          actor: 'phoenix-healing',
          data: { recoveryActionId: done.id, actionId, ...(result.details ?? {}) },
        });
        await this.deps.events.emit(DOMAIN_EVENTS.RECOVERY_EXECUTED, done);
        return { kind: 'EXECUTED', recovery: done, result };
      } catch (err) {
        const timedOut = err instanceof ActionTimeoutError;
        const message = err instanceof Error ? err.message : String(err);
        const failed = await this.mustUpdate(created.id, {
          status: timedOut ? 'TIMED_OUT' : 'FAILED',
          finishedAt: this.clock.now().toISOString(),
          error: message.slice(0, 500),
        });
        await this.deps.timeline.append({
          incidentId: ctx.incidentId,
          stage: 'EXECUTE',
          type: 'recovery.failed',
          message: `${action.name} ${timedOut ? 'timed out' : 'failed'}: ${message}`,
          actor: 'phoenix-healing',
          data: { recoveryActionId: failed.id, actionId },
        });
        await this.deps.events.emit(DOMAIN_EVENTS.RECOVERY_FAILED, failed);
        return { kind: 'FAILED', recovery: failed, error: message };
      }
    } finally {
      await this.deps.locks.release(lockKey, lockOwner);
    }
  }

  private async mustUpdate(
    id: string,
    patch: Parameters<ExecutionRepo['update']>[1],
  ): Promise<RecoveryAction> {
    const updated = await this.deps.executions.update(id, patch);
    if (!updated) throw new HealingError('NOT_FOUND', `Recovery action ${id} disappeared`);
    return updated;
  }

  private runWithTimeout(ctx: ActionContext, actionId: ActionId, timeoutMs: number): Promise<HandlerResult> {
    const action = this.deps.registry.get(actionId);
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        const err = new ActionTimeoutError(timeoutMs);
        controller.abort(err);
        reject(err);
      }, timeoutMs);
    });
    const run = action.handler(
      { ...ctx, control: this.deps.control, sleep: this.sleep, random: this.random },
      controller.signal,
    );
    // Handlers that ignore the signal are still cut off by the race.
    return Promise.race([run, timeout]).finally(() => clearTimeout(timer));
  }
}

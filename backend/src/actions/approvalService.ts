import {
  DEFAULTS,
  DOMAIN_EVENTS,
  hasPermission,
  rejectSchema,
  roleAtLeast,
  type Approval,
  type Role,
} from '@phoenix/shared';
import type { ActionRegistry } from './actionRegistry';
import { HealingError } from './errors';
import {
  systemClock,
  type ApprovalRepo,
  type Clock,
  type EventBus,
  type IncidentState,
  type TimelineSink,
} from './ports';
import type { RegisteredAction } from './types';

export interface Approver {
  id: string;
  role: Role;
  name?: string;
}

export interface ApprovalRequestInput {
  incident: Pick<IncidentState, 'id' | 'number'>;
  action: RegisteredAction;
  reason: string;
  evidenceRefs: string[];
  memoryNote: string | null;
  /** User id, or `phoenix-ai` for AI-proposed actions. */
  requestedBy: string;
}

export interface ApprovalServiceDeps {
  approvals: ApprovalRepo;
  registry: ActionRegistry;
  timeline: TimelineSink;
  events: EventBus;
  clock?: Clock;
  expiryMs?: number;
}

/**
 * Approval rules (spec §11.2): 10-minute expiry, approver role re-checked server-side,
 * self-approval blocked for HIGH/CRITICAL, rejected/expired approvals can never execute,
 * reject requires a reason. All decisions are atomic compare-and-set on PENDING.
 */
export class ApprovalService {
  private readonly clock: Clock;
  private readonly expiryMs: number;

  constructor(private readonly deps: ApprovalServiceDeps) {
    this.clock = deps.clock ?? systemClock;
    this.expiryMs = deps.expiryMs ?? DEFAULTS.healing.approvalExpiryMs;
  }

  async request(input: ApprovalRequestInput): Promise<Approval> {
    const now = this.clock.now();
    const { action, incident } = input;
    const approval = await this.deps.approvals.create({
      incidentId: incident.id,
      incidentNumber: incident.number,
      actionId: action.id,
      riskLevel: action.riskLevel,
      requiredRole: action.requiredRole,
      reason: input.reason,
      evidenceRefs: input.evidenceRefs,
      expectedResult: action.expectedResult,
      blastRadius: action.blastRadius,
      memoryNote: input.memoryNote,
      status: 'PENDING',
      requestedBy: input.requestedBy,
      decidedBy: null,
      decisionReason: null,
      expiresAt: new Date(now.getTime() + this.expiryMs).toISOString(),
      decidedAt: null,
      createdAt: now.toISOString(),
    });
    await this.deps.timeline.append({
      incidentId: incident.id,
      stage: 'POLICY',
      type: 'approval.requested',
      message: `Approval requested for ${action.name} (${action.riskLevel} risk, needs ${action.requiredRole})`,
      actor: input.requestedBy,
      data: { approvalId: approval.id, actionId: action.id, expiresAt: approval.expiresAt },
    });
    await this.deps.events.emit(DOMAIN_EVENTS.APPROVAL_REQUESTED, approval);
    return approval;
  }

  private async load(id: string): Promise<Approval> {
    const approval = await this.deps.approvals.findById(id);
    if (!approval) throw new HealingError('NOT_FOUND', 'Approval not found');
    return approval;
  }

  private assertCanDecide(approval: Approval, approver: Approver): void {
    if (!hasPermission(approver.role, 'approvals:decide')) {
      throw new HealingError('FORBIDDEN', `Role ${approver.role} cannot decide approvals`);
    }
    if (!roleAtLeast(approver.role, approval.requiredRole)) {
      throw new HealingError(
        'FORBIDDEN',
        `${approval.actionId} requires ${approval.requiredRole} or higher to decide`,
      );
    }
  }

  /** Throws if not PENDING; marks it EXPIRED (and throws) if past its expiry. */
  private async assertPendingAndFresh(approval: Approval): Promise<void> {
    if (approval.status === 'EXPIRED') throw new HealingError('APPROVAL_EXPIRED', 'Approval has expired');
    if (approval.status !== 'PENDING') {
      throw new HealingError('CONFLICT', `Approval already ${approval.status.toLowerCase()}`);
    }
    const now = this.clock.now();
    if (now.getTime() >= new Date(approval.expiresAt).getTime()) {
      await this.markExpired(approval, now);
      throw new HealingError('APPROVAL_EXPIRED', 'Approval has expired');
    }
  }

  async approve(id: string, approver: Approver, note?: string): Promise<Approval> {
    const approval = await this.load(id);
    this.assertCanDecide(approval, approver);
    await this.assertPendingAndFresh(approval);
    const highRisk = approval.riskLevel === 'HIGH' || approval.riskLevel === 'CRITICAL';
    if (highRisk && approval.requestedBy === approver.id) {
      throw new HealingError('FORBIDDEN', 'Self-approval is not allowed for HIGH/CRITICAL risk actions');
    }
    const decided = await this.deps.approvals.decideIfPending(id, {
      status: 'APPROVED',
      decidedBy: approver.id,
      decisionReason: note?.trim() || null,
      decidedAt: this.clock.now().toISOString(),
    });
    if (!decided) throw new HealingError('CONFLICT', 'Approval was decided concurrently');
    await this.record(decided, approver, `Approved ${decided.actionId}`);
    return decided;
  }

  async reject(id: string, approver: Approver, reason: string): Promise<Approval> {
    const parsed = rejectSchema.safeParse({ reason });
    if (!parsed.success) {
      throw new HealingError('VALIDATION_ERROR', 'A rejection reason (min 3 characters) is required');
    }
    const approval = await this.load(id);
    this.assertCanDecide(approval, approver);
    await this.assertPendingAndFresh(approval);
    const decided = await this.deps.approvals.decideIfPending(id, {
      status: 'REJECTED',
      decidedBy: approver.id,
      decisionReason: parsed.data.reason,
      decidedAt: this.clock.now().toISOString(),
    });
    if (!decided) throw new HealingError('CONFLICT', 'Approval was decided concurrently');
    await this.record(decided, approver, `Rejected ${decided.actionId}: ${parsed.data.reason}`);
    return decided;
  }

  /** Expires every PENDING approval past its deadline. Returns the expired approvals. */
  async expireStale(): Promise<Approval[]> {
    const now = this.clock.now();
    const stale = await this.deps.approvals.listPendingExpiredBefore(now);
    const expired: Approval[] = [];
    for (const a of stale) {
      const done = await this.markExpired(a, now);
      if (done) expired.push(done);
    }
    return expired;
  }

  /** Gate used before execution: only an APPROVED, matching approval passes. */
  async assertExecutable(id: string, incidentId: string, actionId?: string): Promise<Approval> {
    const approval = await this.load(id);
    if (approval.incidentId !== incidentId || (actionId !== undefined && approval.actionId !== actionId)) {
      throw new HealingError('POLICY_DENIED', 'Approval does not match this incident/action');
    }
    if (approval.status === 'EXPIRED') throw new HealingError('APPROVAL_EXPIRED', 'Approval has expired');
    if (approval.status !== 'APPROVED') {
      throw new HealingError('POLICY_DENIED', `Approval is ${approval.status}; action cannot execute`);
    }
    return approval;
  }

  private async markExpired(approval: Approval, now: Date): Promise<Approval | null> {
    const done = await this.deps.approvals.decideIfPending(approval.id, {
      status: 'EXPIRED',
      decidedBy: null,
      decisionReason: 'Expired without a decision',
      decidedAt: now.toISOString(),
    });
    if (done) await this.record(done, null, `Approval for ${done.actionId} expired`);
    return done;
  }

  private async record(approval: Approval, approver: Approver | null, message: string): Promise<void> {
    await this.deps.timeline.append({
      incidentId: approval.incidentId,
      stage: 'POLICY',
      type: 'approval.resolved',
      message,
      actor: approver?.name ?? approver?.id ?? 'system',
      data: { approvalId: approval.id, status: approval.status, actionId: approval.actionId },
    });
    await this.deps.events.emit(DOMAIN_EVENTS.APPROVAL_RESOLVED, approval);
  }
}

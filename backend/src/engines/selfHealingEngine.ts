import {
  ACTION_IDS,
  DOMAIN_EVENTS,
  type ActionId,
  type Approval,
  type Environment,
  type IncidentStatus,
  type MetricSnapshot,
  type PolicyDecision,
  type RecoveryAction,
  type SafetyPolicy,
} from '@phoenix/shared';
import type { ActionExecutor, ExecutionAuthorization } from '../actions/actionExecutor';
import type { ActionRegistry } from '../actions/actionRegistry';
import type { ApprovalService, Approver } from '../actions/approvalService';
import { HealingError } from '../actions/errors';
import {
  summarizeAttempt,
  systemClock,
  type Clock,
  type DemoControlClient,
  type EventBus,
  type ExecutionRepo,
  type IncidentState,
  type TimelineSink,
} from '../actions/ports';
import { DEFAULT_SAFETY_POLICY, evaluate } from '../actions/safetyPolicy';
import type { ActionContext, RegisteredAction } from '../actions/types';
import type { IncidentResponseEngine } from './incidentResponseEngine';
import type { VerificationEngine, VerificationResult } from './verificationEngine';

export interface SelfHealingEngineDeps {
  registry: ActionRegistry;
  executor: ActionExecutor;
  approvals: ApprovalService;
  incidentEngine: IncidentResponseEngine;
  verification: VerificationEngine;
  executions: ExecutionRepo;
  control: DemoControlClient;
  timeline: TimelineSink;
  events: EventBus;
  /** Current SystemConfiguration safety policy (read fresh on every decision). */
  policy?: () => Promise<SafetyPolicy> | SafetyPolicy;
  clock?: Clock;
}

export interface ProposeInput {
  incident: IncidentState;
  environment: Environment;
  /** Untrusted (AI output): validated against the registry before anything else. */
  actionId: string;
  reason: string;
  evidenceRefs?: string[];
  memoryNote?: string | null;
  /** `phoenix-ai` for AI proposals, or the user id. */
  proposedBy: string;
  /** Metrics just before the action (for the before/after comparison). */
  before: MetricSnapshot | null;
  /** Per-application last execution times (cooldowns). */
  lastExecutedAt?: ActionContext['lastExecutedAt'];
}

export interface ExecuteApprovedInput {
  approvalId: string;
  incident: IncidentState;
  environment: Environment;
  actor: Approver;
  before: MetricSnapshot | null;
  lastExecutedAt?: ActionContext['lastExecutedAt'];
}

export type HealingOutcome =
  | { kind: 'DENIED'; decision: PolicyDecision }
  | { kind: 'AWAITING_APPROVAL'; decision: PolicyDecision; approval: Approval }
  | { kind: 'LOCKED'; decision: PolicyDecision; reason: string; incident: IncidentState }
  | { kind: 'DUPLICATE'; decision: PolicyDecision; recovery: RecoveryAction | null }
  | {
      kind: 'RESOLVED' | 'ESCALATED';
      decision: PolicyDecision;
      recovery: RecoveryAction;
      verification: VerificationResult | null;
      incident: IncidentState;
    };

const isActionId = (v: string): v is ActionId => (ACTION_IDS as readonly string[]).includes(v);

/**
 * Orchestration helper for the lead's orchestrator (spec §9 steps 6-10):
 * propose → policy → (approval | automatic execute) → verify → resolve/escalate.
 */
export class SelfHealingEngine {
  private readonly clock: Clock;

  constructor(private readonly deps: SelfHealingEngineDeps) {
    this.clock = deps.clock ?? systemClock;
  }

  private async policy(): Promise<SafetyPolicy> {
    return this.deps.policy ? await this.deps.policy() : DEFAULT_SAFETY_POLICY;
  }

  async buildContext(
    incident: IncidentState,
    environment: Environment,
    lastExecutedAt: ActionContext['lastExecutedAt'] = {},
  ): Promise<ActionContext> {
    const [controlState, prior] = await Promise.all([
      this.deps.control.getState(incident.applicationId).catch(() => null),
      this.deps.executions.listByIncident(incident.id),
    ]);
    return {
      incidentId: incident.id,
      incidentNumber: incident.number,
      applicationId: incident.applicationId,
      applicationName: incident.applicationName,
      environment,
      category: incident.category,
      incidentStatus: incident.status,
      controlState,
      priorAttempts: prior.map(summarizeAttempt),
      lastExecutedAt,
      now: this.clock.now(),
    };
  }

  /** Action ids the AI may pick from for this incident (feed into the AI output enum). */
  async permittedActions(
    incident: IncidentState,
    environment: Environment,
    lastExecutedAt?: ActionContext['lastExecutedAt'],
  ): Promise<{ ids: ActionId[]; decisions: PolicyDecision[] }> {
    const ctx = await this.buildContext(incident, environment, lastExecutedAt);
    const decisions = this.deps.registry.evaluateAll(ctx, await this.policy());
    return { ids: decisions.filter((d) => d.allowed).map((d) => d.actionId), decisions };
  }

  async propose(input: ProposeInput): Promise<HealingOutcome> {
    const { incident } = input;
    if (!isActionId(input.actionId)) {
      throw new HealingError('POLICY_DENIED', `Unknown action "${input.actionId}" is not allow-listed`);
    }
    const action = this.deps.registry.get(input.actionId);
    const ctx = await this.buildContext(incident, input.environment, input.lastExecutedAt);
    const decision = evaluate(action, ctx, await this.policy());
    await this.recordDecision(incident.id, decision, input.proposedBy);

    if (!decision.allowed) return { kind: 'DENIED', decision };

    if (decision.requiresApproval) {
      if (incident.status === 'IDENTIFIED') {
        await this.deps.incidentEngine.transition(
          incident.id,
          'IDENTIFIED',
          'AWAITING_APPROVAL',
          `${action.name} needs ${action.requiredRole} approval`,
          input.proposedBy,
        );
      } else if (incident.status !== 'AWAITING_APPROVAL' && incident.status !== 'ESCALATED') {
        throw new HealingError('CONFLICT', `Cannot request approval while incident is ${incident.status}`);
      }
      const approval = await this.deps.approvals.request({
        incident,
        action,
        reason: input.reason,
        evidenceRefs: input.evidenceRefs ?? [],
        memoryNote: input.memoryNote ?? null,
        requestedBy: input.proposedBy,
      });
      return { kind: 'AWAITING_APPROVAL', decision, approval };
    }

    if (incident.status !== 'IDENTIFIED') {
      throw new HealingError('CONFLICT', `Automatic execution requires IDENTIFIED, incident is ${incident.status}`);
    }
    return this.runAndVerify({
      incident,
      from: 'IDENTIFIED',
      action,
      ctx,
      decision,
      authorization: { kind: 'automatic', decision },
      triggeredBy: 'phoenix-auto',
      before: input.before,
    });
  }

  /** Executes an APPROVED action. Rejected / expired / pending approvals never execute. */
  async executeApproved(input: ExecuteApprovedInput): Promise<HealingOutcome> {
    const { incident } = input;
    const approval = await this.deps.approvals.assertExecutable(input.approvalId, incident.id);
    const action = this.deps.registry.get(approval.actionId);
    const ctx = await this.buildContext(incident, input.environment, input.lastExecutedAt);
    const decision = evaluate(action, ctx, await this.policy());
    await this.recordDecision(incident.id, decision, input.actor.id);
    if (!decision.allowed) {
      throw new HealingError('POLICY_DENIED', `Policy no longer allows ${action.id}`, {
        reasons: decision.reasons,
      });
    }
    if (incident.status !== 'AWAITING_APPROVAL' && incident.status !== 'ESCALATED') {
      throw new HealingError('CONFLICT', `Cannot execute an approved action while incident is ${incident.status}`);
    }
    return this.runAndVerify({
      incident,
      from: incident.status,
      action,
      ctx,
      decision,
      authorization: { kind: 'approval', approval },
      triggeredBy: input.actor.id,
      before: input.before,
    });
  }

  /** After a rejection: the action never runs; a human takes over. */
  async handleRejected(incident: IncidentState, approval: Approval): Promise<IncidentState> {
    if (incident.status !== 'AWAITING_APPROVAL') return incident;
    return this.deps.incidentEngine.escalate(
      incident.id,
      'AWAITING_APPROVAL',
      `${approval.actionId} rejected: ${approval.decisionReason ?? 'no reason'}`,
      approval.decidedBy ?? 'system',
    );
  }

  private async recordDecision(incidentId: string, decision: PolicyDecision, actor: string): Promise<void> {
    await this.deps.timeline.append({
      incidentId,
      stage: 'POLICY',
      type: 'policy.evaluated',
      message: decision.allowed
        ? `${decision.actionId}: ${decision.requiresApproval ? 'requires approval' : 'automatic execution permitted'}`
        : `${decision.actionId}: denied (${decision.reasons.at(-1) ?? 'policy'})`,
      actor,
      data: { decision },
    });
    await this.deps.events.emit(DOMAIN_EVENTS.POLICY_EVALUATED, { incidentId, decision });
  }

  private async runAndVerify(args: {
    incident: IncidentState;
    from: IncidentStatus;
    action: RegisteredAction;
    ctx: ActionContext;
    decision: PolicyDecision;
    authorization: ExecutionAuthorization;
    triggeredBy: string;
    before: MetricSnapshot | null;
  }): Promise<HealingOutcome> {
    const { incident, action, ctx, decision } = args;
    const attempt = ctx.priorAttempts.filter((a) => a.actionId === action.id).length + 1;

    const mitigating = await this.deps.incidentEngine.transition(
      incident.id,
      args.from,
      'MITIGATING',
      `Executing ${action.name}`,
      args.triggeredBy,
    );
    const outcome = await this.deps.executor.execute({
      ctx,
      actionId: action.id,
      attempt,
      authorization: args.authorization,
      triggeredBy: args.triggeredBy,
    });

    if (outcome.kind === 'DUPLICATE') return { kind: 'DUPLICATE', decision, recovery: outcome.recovery };
    if (outcome.kind === 'LOCKED') {
      const escalated = await this.deps.incidentEngine.escalate(
        mitigating.id,
        'MITIGATING',
        outcome.reason,
      );
      return { kind: 'LOCKED', decision, reason: outcome.reason, incident: escalated };
    }
    if (outcome.kind === 'FAILED') {
      const escalated = await this.deps.incidentEngine.escalate(
        incident.id,
        'MITIGATING',
        `${action.name} failed: ${outcome.error}. No automatic retry.`,
      );
      return { kind: 'ESCALATED', decision, recovery: outcome.recovery, verification: null, incident: escalated };
    }

    await this.deps.incidentEngine.transition(
      incident.id,
      'MITIGATING',
      'MONITORING',
      `${action.name} executed; verifying independently`,
      'phoenix-healing',
    );
    const verified = await this.deps.verification.verifyRecovery({
      incident,
      recoveryActionId: outcome.recovery.id,
      before: args.before,
    });
    return {
      kind: verified.passed ? 'RESOLVED' : 'ESCALATED',
      decision,
      recovery: verified.recovery,
      verification: verified.result,
      incident: verified.incident,
    };
  }
}

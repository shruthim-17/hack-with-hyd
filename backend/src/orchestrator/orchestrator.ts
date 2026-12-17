/**
 * Lifecycle orchestrator (spec §1, §9): detection → incident → investigation (Hindsight recall,
 * Memory ON/OFF) → recommendation → safety policy → approval | automatic execution → independent
 * verification → Hindsight retain → learn. Every step is persisted (timeline/DB) before broadcast.
 */
import { Types } from 'mongoose';
import {
  DOMAIN_EVENTS,
  SOCKET_EVENTS,
  type ActionId,
  type Approval,
  type Category,
  type Environment,
  type FailureDetected,
  type Incident,
  type IncidentStatus,
  type InvestigationReport,
  type MemoryMode,
  type MetricSnapshot,
  type RecoveryAction,
  type RecoveryOutcome,
} from '@phoenix/shared';
import type { IncidentState, TimelineSink } from '../actions/ports';
import type { ApprovalService as HealingApprovals, Approver } from '../actions/approvalService';
import type { InvestigationAgent } from '../agents/investigationAgent';
import type { MemoryAgent } from '../agents/memoryAgent';
import type {
  IncidentResponseEngine,
  IncidentTransitionedEvent,
} from '../engines/incidentResponseEngine';
import type { HealingOutcome, SelfHealingEngine } from '../engines/selfHealingEngine';
import type { InvestigationContext } from '../integrations/ai/types';
import type { RetainInput } from '../integrations/memory/types';
import { enqueue } from '../jobs/queue';
import type { Logger } from '../middleware/logger';
import {
  ApplicationLogModel,
  ApplicationModel,
  ConfigSnapshotModel,
  DeploymentEventModel,
  IncidentModel,
  InvestigationReportModel,
  MonitoringMetricModel,
  RecoveryActionModel,
  nextIncidentNumber,
} from '../models';
import { toIncidentDto, type NotificationService } from '../services';
import type { Broadcaster } from '../sockets';
import type { DomainBus } from './bus';
import { toReportDto } from './repos';

type Lean = Record<string, unknown>;
const oid = (id: string) => new Types.ObjectId(id);
const iso = (d: unknown): string => (d instanceof Date ? d.toISOString() : String(d));

export const INVESTIGATE_JOB = 'incident.investigate';

export interface OrchestratorDeps {
  bus: DomainBus;
  broadcaster: Broadcaster;
  notifications: NotificationService;
  investigator: InvestigationAgent;
  memoryAgent: MemoryAgent;
  healing: SelfHealingEngine;
  healingApprovals: HealingApprovals;
  incidentEngine: IncidentResponseEngine;
  timeline: TimelineSink;
  logger: Logger;
}

export class Orchestrator {
  /** Global Memory ON/OFF (Stage Mode toggle). Per-request mode overrides it. */
  memoryMode: MemoryMode = 'ON';
  private readonly running = new Set<string>();

  constructor(private readonly d: OrchestratorDeps) {}

  /** Subscribes to domain events from detection, healing and verification. */
  attach(): void {
    const { bus } = this.d;
    bus.on(DOMAIN_EVENTS.FAILURE_DETECTED, (p) => this.onFailureDetected(p as FailureDetected));
    bus.on(DOMAIN_EVENTS.INCIDENT_TRANSITIONED, (p) =>
      this.onTransitioned(p as IncidentTransitionedEvent),
    );
    bus.on(DOMAIN_EVENTS.APPROVAL_REQUESTED, (p) => this.onApprovalRequested(p as Approval));
    bus.on(DOMAIN_EVENTS.APPROVAL_RESOLVED, (p) =>
      this.d.broadcaster.broadcast(SOCKET_EVENTS.APPROVAL_RESOLVED, p as Approval),
    );
    bus.on(DOMAIN_EVENTS.RECOVERY_STARTED, (p) =>
      this.d.broadcaster.broadcast(SOCKET_EVENTS.RECOVERY_STARTED, p as RecoveryAction),
    );
    bus.on(DOMAIN_EVENTS.RECOVERY_EXECUTED, (p) => this.onRecoveryExecuted(p as RecoveryAction));
    bus.on(DOMAIN_EVENTS.VERIFICATION_PROGRESS, (p) =>
      this.d.broadcaster.broadcast(SOCKET_EVENTS.VERIFICATION_PROGRESS, p as never),
    );
    bus.on(DOMAIN_EVENTS.RECOVERY_VERIFIED, (p) => this.onRecoveryVerified(p as RecoveryAction));
    bus.on(DOMAIN_EVENTS.RECOVERY_FAILED, (p) =>
      this.d.broadcaster.broadcast(SOCKET_EVENTS.RECOVERY_FAILED, p as RecoveryAction),
    );
    bus.on(DOMAIN_EVENTS.INCIDENT_ESCALATED, (p) =>
      this.onEscalated(p as { incidentId: string; number: string; reason: string; at: string }),
    );
  }

  // ── Detection → incident ───────────────────────────────────────────────
  async onFailureDetected(f: FailureDetected): Promise<Incident | null> {
    const app = await ApplicationModel.findById(f.applicationId).lean();
    if (!app) return null;
    let doc;
    try {
      doc = await IncidentModel.create({
        number: await nextIncidentNumber(),
        applicationId: app._id,
        applicationName: app.name,
        title: f.title,
        description: f.description,
        category: f.category as Incident['category'],
        severity: f.severity,
        status: 'DETECTED',
        fingerprint: f.fingerprint,
        detectedAt: new Date(f.detectedAt),
        failureStartedAt: new Date(f.failureStartedAt),
        evidenceRefs: f.evidenceRefs,
        createdBy: 'phoenix-detection',
      });
    } catch (err) {
      if ((err as { code?: number }).code === 11000) return null; // open incident with same fingerprint exists
      throw err;
    }
    const incident = toIncidentDto(doc.toObject() as unknown as Lean);
    await this.d.timeline.append({
      incidentId: incident.id,
      stage: 'MONITOR',
      type: 'monitor.breach',
      message: `Monitoring saw ${f.ruleIds.join(', ') || 'anomalies'} on ${app.name}`,
      actor: 'phoenix-monitoring',
      data: { ruleIds: f.ruleIds, failureStartedAt: f.failureStartedAt },
    });
    await this.d.timeline.append({
      incidentId: incident.id,
      stage: 'DETECT',
      type: 'failure.detected',
      message: `${f.category} failure detected (${f.severity}): ${f.signature}`,
      actor: 'phoenix-detection',
      data: { fingerprint: f.fingerprint, signature: f.signature },
    });
    await this.d.timeline.append({
      incidentId: incident.id,
      stage: 'INCIDENT',
      type: 'incident.created',
      message: `${incident.number} opened automatically`,
      actor: 'phoenix',
    });
    this.d.broadcaster.broadcast(SOCKET_EVENTS.INCIDENT_CREATED, incident);
    if (incident.severity === 'P0' || incident.severity === 'P1') {
      await this.d.notifications.create({
        type: 'CRITICAL_INCIDENT',
        title: `${incident.number} · ${incident.title}`,
        body: `${incident.severity} incident on ${incident.applicationName}`,
        severity: incident.severity,
        incidentId: incident.id,
      });
    }
    await enqueue(
      INVESTIGATE_JOB,
      { incidentId: incident.id, memoryMode: this.memoryMode, lifecycle: true },
      {
        idempotencyKey: `investigate:${incident.id}:lifecycle`,
      },
    );
    return incident;
  }

  // ── Investigation ───────────────────────────────────────────────────────
  /**
   * Runs an investigation. With `lifecycle`, the incident moves DETECTED → INVESTIGATING →
   * IDENTIFIED and healing proceeds; otherwise it only produces a report (Memory ON/OFF compare).
   */
  async investigate(
    incidentId: string,
    memoryMode: MemoryMode,
    lifecycle: boolean,
  ): Promise<InvestigationReport> {
    const key = `${incidentId}:${memoryMode}:${lifecycle}`;
    if (this.running.has(key)) throw new Error('Investigation already running for this incident');
    this.running.add(key);
    try {
      let state = await this.state(incidentId);
      if (lifecycle && state.status === 'DETECTED') {
        state = await this.transitionVia(
          state,
          'INVESTIGATING',
          `AI investigation started (memory ${memoryMode})`,
        );
      }
      const env = await this.environmentOf(state.applicationId);
      const { ids, decisions } = await this.d.healing.permittedActions(state, env);
      const ctx = await this.buildContext(
        incidentId,
        ids,
        decisions.filter((x) => x.requiresApproval).map((x) => x.actionId),
      );
      const report = await this.d.investigator.investigate(ctx, { memoryMode });
      if (lifecycle) await this.afterInvestigation(incidentId, report, env);
      return report;
    } finally {
      this.running.delete(key);
    }
  }

  private async afterInvestigation(
    incidentId: string,
    report: InvestigationReport,
    env: Environment,
  ): Promise<void> {
    const out = report.output;
    if (!out) {
      const s = await this.state(incidentId);
      if (s.status === 'INVESTIGATING')
        await this.d.incidentEngine.escalate(incidentId, 'INVESTIGATING', 'Investigation failed');
      return;
    }
    const factRefs = out.facts.flatMap((f) => f.evidenceRefs);
    const detected = await IncidentModel.findById(incidentId).select('category').lean();
    const category = refineCategory((detected?.category ?? 'UNKNOWN') as Category, out.category);
    await IncidentModel.updateOne(
      { _id: incidentId },
      {
        $set: {
          investigation: out,
          rootCause: out.rootCause,
          category,
          severity: out.severity,
          recommendedAction: out.recommendedActionId,
          aiSummary: out.summary,
          reportId: oid(report.id),
        },
        $addToSet: { evidenceRefs: { $each: factRefs } },
      },
    );
    await this.d.timeline.append({
      incidentId,
      stage: 'ROOT_CAUSE',
      type: 'root-cause.identified',
      message: `${out.rootCause} (confidence ${Math.round(out.confidence * 100)}%, ${report.provider})`,
      actor: `ai:${report.provider}`,
      data: {
        confidence: out.confidence,
        provider: report.provider,
        memoryMode: report.memoryMode,
      },
    });
    if (report.memory) {
      const ok = report.memory.matches.filter((m) => m.label === 'SUCCESSFUL_FIX').length;
      await this.d.timeline.append({
        incidentId,
        stage: 'MEMORY',
        type: 'memory.recalled',
        message: `${report.memory.matches.length} memories recalled from ${report.memory.backend === 'hindsight' ? 'Hindsight' : 'local fallback'} (${ok} successful fixes)`,
        actor: 'phoenix-memory',
        data: {
          backend: report.memory.backend,
          bankId: report.memory.bankId,
          fallbackReason: report.memory.fallbackReason,
        },
      });
    }
    await this.d.notifications.create({
      type: 'INVESTIGATION_COMPLETE',
      title: `Investigation complete`,
      body: out.summary.slice(0, 280),
      severity: out.severity,
      incidentId,
    });
    let state = await this.state(incidentId);
    state = await this.transitionVia(state, 'IDENTIFIED', 'Root cause identified');

    if (!out.recommendedActionId) {
      await this.d.incidentEngine.escalate(
        incidentId,
        'IDENTIFIED',
        'No permitted recovery action; human needed',
      );
      return;
    }
    await this.d.timeline.append({
      incidentId,
      stage: 'RECOMMEND',
      type: 'action.recommended',
      message: `Recommended ${out.recommendedActionId}${out.memoryInfluence ? ` · ${out.memoryInfluence}` : ''}`,
      actor: `ai:${report.provider}`,
      data: { actionId: out.recommendedActionId, alternatives: out.alternativeActionIds },
    });
    const outcome = await this.d.healing.propose({
      incident: state,
      environment: env,
      actionId: out.recommendedActionId,
      reason: out.summary.slice(0, 900) || out.rootCause,
      evidenceRefs: factRefs,
      memoryNote: out.memoryInfluence,
      proposedBy: 'phoenix-ai',
      before: await this.latestSnapshot(state.applicationId),
      lastExecutedAt: await this.lastExecutedAt(state.applicationId),
    });
    await this.handleOutcome(incidentId, outcome);
  }

  // ── Approval (from API) ─────────────────────────────────────────────────
  async approve(approvalId: string, approver: Approver, note?: string): Promise<Approval> {
    const approval = await this.d.healingApprovals.approve(approvalId, approver, note);
    void this.executeApproved(approval, approver).catch((err: unknown) =>
      this.d.logger.error({ err: (err as Error).message, approvalId }, 'approved execution failed'),
    );
    return approval;
  }

  async reject(approvalId: string, approver: Approver, reason: string): Promise<Approval> {
    const approval = await this.d.healingApprovals.reject(approvalId, approver, reason);
    const state = await this.state(approval.incidentId);
    await this.d.healing.handleRejected(state, approval);
    await this.learn(
      approval.incidentId,
      'REJECTED',
      approval.actionId,
      `Rejected by ${approver.name ?? approver.id}: ${reason}`,
    );
    return approval;
  }

  private async executeApproved(approval: Approval, approver: Approver): Promise<void> {
    const state = await this.state(approval.incidentId);
    const outcome = await this.d.healing.executeApproved({
      approvalId: approval.id,
      incident: state,
      environment: await this.environmentOf(state.applicationId),
      actor: approver,
      before: await this.latestSnapshot(state.applicationId),
      lastExecutedAt: await this.lastExecutedAt(state.applicationId),
    });
    await this.handleOutcome(
      approval.incidentId,
      outcome,
      `Approved by ${approver.name ?? approver.id}`,
    );
  }

  /** Manual propose/execute from the Self-Healing Center (policy re-checked server-side). */
  async proposeManual(
    incidentId: string,
    actionId: ActionId,
    reason: string,
    actor: string,
  ): Promise<HealingOutcome> {
    const state = await this.state(incidentId);
    const outcome = await this.d.healing.propose({
      incident: state,
      environment: await this.environmentOf(state.applicationId),
      actionId,
      reason,
      proposedBy: actor,
      before: await this.latestSnapshot(state.applicationId),
      lastExecutedAt: await this.lastExecutedAt(state.applicationId),
    });
    await this.handleOutcome(incidentId, outcome);
    return outcome;
  }

  private async handleOutcome(
    incidentId: string,
    outcome: HealingOutcome,
    approvalNote?: string,
  ): Promise<void> {
    switch (outcome.kind) {
      case 'RESOLVED':
        await this.learn(
          incidentId,
          'SUCCESS',
          outcome.recovery.actionId,
          approvalNote ?? 'Automatic (policy allowed)',
          outcome,
        );
        return;
      case 'ESCALATED':
        await this.learn(
          incidentId,
          'FAILED',
          outcome.recovery.actionId,
          approvalNote ?? 'Automatic (policy allowed)',
          outcome,
        );
        return;
      case 'DENIED': {
        const s = await this.state(incidentId);
        if (s.status === 'IDENTIFIED') {
          await this.d.incidentEngine.escalate(
            incidentId,
            'IDENTIFIED',
            `Policy denied: ${outcome.decision.reasons.join('; ')}`,
          );
        }
        return;
      }
      default:
        return;
    }
  }

  // ── Learn: retain into Hindsight (+ mirror) ─────────────────────────────
  private async learn(
    incidentId: string,
    outcome: RecoveryOutcome,
    actionId: ActionId | null,
    approvalDecision: string,
    healing?: Extract<HealingOutcome, { kind: 'RESOLVED' | 'ESCALATED' }>,
  ): Promise<void> {
    const inc = await IncidentModel.findById(incidentId).lean();
    if (!inc) return;
    const logs = await ApplicationLogModel.find({
      applicationId: inc.applicationId,
      level: { $in: ['error', 'fatal', 'warn'] },
      timestamp: { $lte: new Date() },
    })
      .sort({ timestamp: -1 })
      .limit(5)
      .lean();
    const out = inc.investigation as InvestigationReport['output'];
    const resolvedAt = inc.resolvedAt as Date | null | undefined;
    const input: RetainInput = {
      applicationId: String(inc.applicationId),
      applicationName: inc.applicationName,
      incidentId,
      incidentNumber: inc.number,
      fingerprint: inc.fingerprint,
      category: inc.category as RetainInput['category'],
      problem: out?.problem ?? inc.title,
      errorSignature: inc.description || inc.title,
      rootCause: inc.rootCause ?? out?.rootCause ?? 'unknown',
      confirmedRootCause: null,
      evidenceSummary: (out?.facts ?? [])
        .map((f) => f.text)
        .join(' | ')
        .slice(0, 1500),
      keyLogLines: logs.map((l) => l.message.slice(0, 300)),
      actionId,
      approvalDecision,
      outcome,
      executionStatus: healing?.recovery.status ?? (outcome === 'REJECTED' ? 'BLOCKED' : 'PENDING'),
      verification: {
        before: healing?.verification?.before ?? null,
        after: healing?.verification?.after ?? null,
      },
      resolutionTimeMs: resolvedAt
        ? resolvedAt.getTime() - (inc.detectedAt as Date).getTime()
        : null,
      confidence: out?.confidence ?? null,
      occurredAt: iso(inc.detectedAt),
    };
    const result = await this.d.memoryAgent.retainOutcome(input);
    await this.d.timeline.append({
      incidentId,
      stage: 'LEARN',
      type: 'memory.retained',
      message:
        result.backend === 'hindsight'
          ? `Outcome ${outcome} retained into Hindsight bank`
          : `Outcome ${outcome} stored in local memory (${result.queued ? 'queued for Hindsight replay' : 'Hindsight unavailable'})`,
      actor: 'phoenix-memory',
      data: { backend: result.backend, queued: result.queued, outcome },
    });
    this.d.bus.emit(DOMAIN_EVENTS.LEARNING_RECORDED, { incidentId, outcome });
    await this.broadcastIncident(incidentId);
  }

  // ── Event handlers (persist already done by the engines → broadcast) ────
  private async onTransitioned(e: IncidentTransitionedEvent): Promise<void> {
    await this.broadcastIncident(e.incident.id, e.from);
  }

  private async onApprovalRequested(a: Approval): Promise<void> {
    this.d.broadcaster.broadcast(SOCKET_EVENTS.APPROVAL_REQUESTED, a);
    await this.d.notifications.create({
      type: 'APPROVAL_REQUIRED',
      title: `Approval needed: ${a.actionId}`,
      body: `${a.incidentNumber} · ${a.riskLevel} risk · ${a.reason.slice(0, 200)}`,
      severity: null,
      incidentId: a.incidentId,
    });
  }

  private async onRecoveryExecuted(r: RecoveryAction): Promise<void> {
    this.d.broadcaster.broadcast(SOCKET_EVENTS.RECOVERY_EXECUTED, r);
    await this.d.notifications.create({
      type: 'ACTION_EXECUTED',
      title: `${r.actionId} executed`,
      body: `Attempt ${r.attempt} ${r.status.toLowerCase()}; verifying recovery`,
      severity: null,
      incidentId: r.incidentId,
    });
  }

  private async onRecoveryVerified(r: RecoveryAction): Promise<void> {
    this.d.broadcaster.broadcast(SOCKET_EVENTS.RECOVERY_VERIFIED, r);
    await this.d.notifications.create({
      type: 'RECOVERY_SUCCEEDED',
      title: `Recovery verified`,
      body: `${r.actionId} fixed the incident; resolved after a healthy stability window`,
      severity: null,
      incidentId: r.incidentId,
    });
  }

  private async onEscalated(e: {
    incidentId: string;
    number: string;
    reason: string;
    at: string;
  }): Promise<void> {
    this.d.broadcaster.broadcast(SOCKET_EVENTS.INCIDENT_ESCALATED, e);
    await this.d.notifications.create({
      type: 'INCIDENT_ESCALATED',
      title: `${e.number} escalated`,
      body: e.reason,
      severity: null,
      incidentId: e.incidentId,
    });
  }

  async broadcastIncident(incidentId: string, previousStatus?: IncidentStatus): Promise<void> {
    const d = await IncidentModel.findById(incidentId).lean();
    if (!d) return;
    this.d.broadcaster.broadcast(SOCKET_EVENTS.INCIDENT_UPDATED, {
      ...toIncidentDto(d as Lean),
      previousStatus: previousStatus ?? null,
    });
  }

  // ── Helpers ──────────────────────────────────────────────────────────────
  private async transitionVia(
    state: IncidentState,
    to: IncidentStatus,
    reason: string,
  ): Promise<IncidentState> {
    return this.d.incidentEngine.transition(state.id, state.status, to, reason, 'phoenix');
  }

  async state(incidentId: string): Promise<IncidentState> {
    const d = await IncidentModel.findById(incidentId).lean();
    if (!d)
      throw Object.assign(new Error('Incident not found'), { status: 404, code: 'NOT_FOUND' });
    const x = toIncidentDto(d as Lean);
    return {
      id: x.id,
      number: x.number,
      applicationId: x.applicationId,
      applicationName: x.applicationName,
      status: x.status,
      category: x.category,
      severity: x.severity,
      resolvedAt: x.resolvedAt,
      closedAt: x.closedAt,
    };
  }

  private async environmentOf(applicationId: string): Promise<Environment> {
    const a = await ApplicationModel.findById(applicationId).select('environment').lean();
    return (a?.environment as Environment | undefined) ?? 'prod';
  }

  async latestSnapshot(applicationId: string): Promise<MetricSnapshot | null> {
    const m = await MonitoringMetricModel.findOne({ applicationId: oid(applicationId) })
      .sort({ timestamp: -1 })
      .lean();
    if (!m) return null;
    return {
      responseTime: m.responseTime ?? null,
      errorRate: m.errorRate ?? null,
      cpuUsage: m.cpuUsage ?? null,
      memoryUsage: m.memoryUsage ?? null,
      status: m.status,
    };
  }

  private async lastExecutedAt(applicationId: string): Promise<Partial<Record<ActionId, string>>> {
    const rows = await RecoveryActionModel.aggregate<{ _id: ActionId; at: Date }>([
      { $match: { applicationId: oid(applicationId), startedAt: { $ne: null } } },
      { $group: { _id: '$actionId', at: { $max: '$startedAt' } } },
    ]);
    return Object.fromEntries(rows.map((r) => [r._id, r.at.toISOString()]));
  }

  private async buildContext(
    incidentId: string,
    allowed: ActionId[],
    approvalRequired: ActionId[],
  ): Promise<InvestigationContext> {
    const inc = await IncidentModel.findById(incidentId).lean();
    if (!inc) throw new Error('Incident not found');
    const appId = inc.applicationId;
    const until = new Date(Math.max(Date.now(), (inc.detectedAt as Date).getTime()));
    const since = new Date(
      ((inc.failureStartedAt as Date | null) ?? (inc.detectedAt as Date)).getTime() - 10 * 60_000,
    );
    const [logs, metrics, deploys, configs] = await Promise.all([
      ApplicationLogModel.find({ applicationId: appId, timestamp: { $gte: since, $lte: until } })
        .sort({ timestamp: -1 })
        .limit(60)
        .lean(),
      MonitoringMetricModel.find({ applicationId: appId, timestamp: { $gte: since, $lte: until } })
        .sort({ timestamp: -1 })
        .limit(30)
        .lean(),
      DeploymentEventModel.find({
        applicationId: appId,
        deployedAt: { $gte: new Date(since.getTime() - 50 * 60_000) },
      })
        .sort({ deployedAt: -1 })
        .limit(5)
        .lean(),
      ConfigSnapshotModel.find({
        applicationId: appId,
        takenAt: { $gte: new Date(since.getTime() - 50 * 60_000) },
      })
        .sort({ takenAt: -1 })
        .limit(5)
        .lean(),
    ]);
    return {
      incident: {
        id: incidentId,
        number: inc.number,
        applicationId: String(appId),
        applicationName: inc.applicationName,
        title: inc.title,
        description: inc.description ?? '',
        category: inc.category as InvestigationContext['incident']['category'],
        severity: inc.severity as InvestigationContext['incident']['severity'],
        fingerprint: inc.fingerprint,
        detectedAt: iso(inc.detectedAt),
        failureStartedAt: inc.failureStartedAt ? iso(inc.failureStartedAt) : null,
      },
      logs: logs.reverse().map((l) => ({
        id: String(l._id),
        timestamp: iso(l.timestamp),
        level: l.level,
        service: l.service,
        message: l.message,
        suspicious: Boolean(l.suspicious),
      })),
      metrics: metrics.reverse().map((m) => ({
        id: String(m._id),
        timestamp: iso(m.timestamp),
        responseTime: m.responseTime ?? null,
        errorRate: m.errorRate ?? null,
        cpuUsage: m.cpuUsage ?? null,
        memoryUsage: m.memoryUsage ?? null,
        status: m.status,
        statusCode: m.statusCode ?? null,
        endpoint: m.endpoint ?? undefined,
      })),
      deployments: deploys.map((x) => ({
        id: String(x._id),
        version: x.version,
        previousVersion: x.previousVersion ?? null,
        status: x.status,
        notes: x.notes ?? '',
        deployedAt: iso(x.deployedAt),
      })),
      configChanges: configs.map((c) => ({
        id: String(c._id),
        key: c.configVersion,
        summary: c.label ?? c.configVersion,
        changedAt: iso(c.takenAt),
      })),
      allowedActions: allowed,
      approvalRequiredActions: approvalRequired,
      memory: null,
    };
  }

  /** Latest report per memory mode for the side-by-side comparison. */
  async compare(incidentId: string): Promise<{
    incidentId: string;
    off: InvestigationReport | null;
    on: InvestigationReport | null;
  }> {
    const [off, on] = await Promise.all(
      (['OFF', 'ON'] as const).map((mode) =>
        InvestigationReportModel.findOne({
          incidentId: oid(incidentId),
          memoryMode: mode,
          status: 'COMPLETED',
        })
          .sort({ startedAt: -1 })
          .lean(),
      ),
    );
    return {
      incidentId,
      off: off ? toReportDto(off as Lean) : null,
      on: on ? toReportDto(on as Lean) : null,
    };
  }
}

/** Symptom categories describe what users see; cause categories describe why. */
const SYMPTOM_CATEGORIES: readonly Category[] = [
  'HTTP_ERRORS',
  'AVAILABILITY',
  'LATENCY',
  'UNKNOWN',
];

/**
 * Detection derives cause categories (DATABASE, CONFIGURATION, ...) from log evidence. A symptom
 * category from the investigation must not overwrite that; a cause category may refine it.
 */
export function refineCategory(detected: Category, investigated: Category): Category {
  if (!SYMPTOM_CATEGORIES.includes(detected) && SYMPTOM_CATEGORIES.includes(investigated))
    return detected;
  return investigated;
}

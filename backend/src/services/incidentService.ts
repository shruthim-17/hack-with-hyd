import { randomUUID } from 'node:crypto';
import { Types } from 'mongoose';
import {
  ROOMS,
  SOCKET_EVENTS,
  isAllowedTransition,
  type CreateIncidentInput,
  type FeedbackInput,
  type Incident,
  type IncidentDetail,
  type IncidentListQuery,
  type IncidentStatus,
  type LifecycleStage,
  type Paginated,
  type TimelineEvent,
} from '@phoenix/shared';
import { ApplicationModel } from '../models/application';
import {
  IncidentModel,
  IncidentTimelineEventModel,
  InvestigationReportModel,
  RecoveryActionModel,
  nextIncidentNumber,
} from '../models/incident';
import { ApprovalModel } from '../models/healing';
import { UserModel } from '../models/user';
import { leanToDto } from '../models/plugins';
import { AppError, notFound } from '../middleware/errors';
import type { AuthUser } from '../middleware/types';
import { redactText } from '../security/redact';
import type { Broadcaster } from '../sockets/broadcaster';
import { normalisePage, type PageQuery } from './pagination';
import type { IncidentTransitionPort, LearningHook } from './ports';
import type { NotificationService } from './notificationService';

type Lean = Record<string, unknown>;
const iso = (d: unknown): string | null => (d ? new Date(d as string).toISOString() : null);

export function toIncidentDto(d: Lean): Incident {
  const assignee = d.assignee as { id?: unknown; name?: string } | null | undefined;
  return {
    id: String(d._id),
    number: d.number as string,
    applicationId: String(d.applicationId),
    applicationName: d.applicationName as string,
    title: d.title as string,
    description: (d.description as string) ?? '',
    category: d.category as Incident['category'],
    severity: d.severity as Incident['severity'],
    status: d.status as Incident['status'],
    fingerprint: d.fingerprint as string,
    detectedAt: iso(d.detectedAt) as string,
    failureStartedAt: iso(d.failureStartedAt),
    investigation: (d.investigation as Incident['investigation']) ?? null,
    rootCause: (d.rootCause as string | null) ?? null,
    evidenceRefs: (d.evidenceRefs as string[]) ?? [],
    recommendedAction: (d.recommendedAction as Incident['recommendedAction']) ?? null,
    assignee: assignee?.id ? { id: String(assignee.id), name: assignee.name ?? '' } : null,
    recoveryAttemptIds: ((d.recoveryAttemptIds as unknown[]) ?? []).map(String),
    resolvedAt: iso(d.resolvedAt),
    closedAt: iso(d.closedAt),
    resolutionNotes: (d.resolutionNotes as string | null) ?? null,
    aiSummary: (d.aiSummary as string | null) ?? null,
    reportId: d.reportId ? String(d.reportId) : null,
    createdAt: iso(d.createdAt) as string,
    updatedAt: iso(d.updatedAt) as string,
  };
}

export function toTimelineDto(d: Lean): TimelineEvent {
  return {
    id: String(d._id),
    incidentId: String(d.incidentId),
    stage: d.stage as LifecycleStage,
    type: d.type as string,
    message: d.message as string,
    actor: d.actor as string,
    ...(d.data ? { data: d.data as Record<string, unknown> } : {}),
    at: iso(d.at) as string,
  };
}

export interface TimelineInput {
  stage: LifecycleStage;
  type: string;
  message: string;
  actor?: string;
  data?: Record<string, unknown>;
}

/** Persists a timeline event (before any broadcast, spec §3.2). Message is redacted. */
export async function addTimelineEvent(incidentId: string, e: TimelineInput): Promise<TimelineEvent> {
  const doc = await IncidentTimelineEventModel.create({
    incidentId,
    stage: e.stage,
    type: e.type,
    message: redactText(e.message).slice(0, 2000),
    actor: e.actor ?? 'system',
    data: e.data,
    at: new Date(),
  });
  return toTimelineDto(doc.toObject() as unknown as Lean);
}

const actorLabel = (u: AuthUser): string => `${u.name} <${u.id}>`;

function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // CSV/formula injection guard
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export interface IncidentServiceDeps {
  broadcaster: Broadcaster;
  notifications: NotificationService;
  learning?: LearningHook;
  transitions?: IncidentTransitionPort;
  /** Called after a manual incident is created (orchestrator enqueues the investigation). */
  onCreated?: (incident: Incident) => Promise<void>;
}

export class IncidentService {
  constructor(private readonly deps: IncidentServiceDeps) {}

  private buildFilter(q: IncidentListQuery): Record<string, unknown> {
    const filter: Record<string, unknown> = {};
    if (q.severity) filter.severity = q.severity;
    if (q.status) filter.status = q.status;
    if (q.applicationId) filter.applicationId = new Types.ObjectId(q.applicationId);
    if (q.from || q.to) {
      filter.detectedAt = { ...(q.from ? { $gte: new Date(q.from) } : {}), ...(q.to ? { $lte: new Date(q.to) } : {}) };
    }
    if (q.q) {
      const term = q.q.trim();
      if (/^INC-\d{1,8}$/i.test(term)) filter.number = term.toUpperCase();
      else filter.$text = { $search: term };
    }
    return filter;
  }

  async list(q: IncidentListQuery & PageQuery): Promise<Paginated<Incident>> {
    const { page, limit, skip } = normalisePage(q);
    const filter = this.buildFilter(q);
    const [docs, total] = await Promise.all([
      IncidentModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      IncidentModel.countDocuments(filter),
    ]);
    return {
      items: docs.map((d) => toIncidentDto(d as unknown as Lean)),
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  private async getLean(id: string): Promise<Lean> {
    const doc = await IncidentModel.findById(id).lean();
    if (!doc) throw notFound('Incident');
    return doc as unknown as Lean;
  }

  async get(id: string): Promise<IncidentDetail> {
    const doc = await this.getLean(id);
    const timeline = await IncidentTimelineEventModel.find({ incidentId: id }).sort({ at: 1, _id: 1 }).lean();
    return { ...toIncidentDto(doc), timeline: timeline.map((t) => toTimelineDto(t as unknown as Lean)) };
  }

  private emitUpdated(incident: Incident, previousStatus: IncidentStatus | null = null): void {
    this.deps.broadcaster.broadcast(
      SOCKET_EVENTS.INCIDENT_UPDATED,
      { ...incident, previousStatus },
      { room: [ROOMS.all] },
    );
  }

  /** Manual incident (Admin/DevOps). Automatic incidents are created by the orchestrator. */
  async create(input: CreateIncidentInput, actor: AuthUser): Promise<Incident> {
    const app = await ApplicationModel.findById(input.applicationId).lean();
    if (!app) throw notFound('Application');
    const now = new Date();
    const doc = await IncidentModel.create({
      number: await nextIncidentNumber(),
      applicationId: app._id,
      applicationName: app.name,
      title: redactText(input.title),
      description: redactText(input.description ?? ''),
      category: input.category ?? 'UNKNOWN',
      severity: input.severity ?? 'P2',
      status: 'DETECTED',
      fingerprint: `manual:${randomUUID()}`,
      detectedAt: now,
      failureStartedAt: now,
      createdBy: actorLabel(actor),
    });
    const incident = toIncidentDto(doc.toObject() as unknown as Lean);
    await addTimelineEvent(incident.id, {
      stage: 'INCIDENT',
      type: 'incident.created',
      message: `${incident.number} opened manually by ${actor.name}`,
      actor: actorLabel(actor),
      data: { severity: incident.severity, category: incident.category },
    });
    this.deps.broadcaster.broadcast(SOCKET_EVENTS.INCIDENT_CREATED, incident);
    if (incident.severity === 'P0') {
      await this.deps.notifications.create({
        type: 'CRITICAL_INCIDENT',
        title: `${incident.number} · ${incident.title}`,
        body: `Critical incident on ${incident.applicationName}`,
        severity: incident.severity,
        incidentId: incident.id,
      });
    }
    if (this.deps.onCreated) await this.deps.onCreated(incident).catch(() => undefined);
    return incident;
  }

  async update(id: string, patch: { title?: string; description?: string; severity?: Incident['severity'] }, actor: AuthUser): Promise<Incident> {
    const set: Record<string, unknown> = {};
    if (patch.title !== undefined) set.title = redactText(patch.title);
    if (patch.description !== undefined) set.description = redactText(patch.description);
    if (patch.severity !== undefined) set.severity = patch.severity;
    const doc = await IncidentModel.findOneAndUpdate({ _id: id }, { $set: set }, { returnDocument: 'after' }).lean();
    if (!doc) throw notFound('Incident');
    const incident = toIncidentDto(doc as unknown as Lean);
    await addTimelineEvent(id, {
      stage: 'INCIDENT',
      type: 'incident.edited',
      message: `Incident details updated (${Object.keys(set).join(', ')})`,
      actor: actorLabel(actor),
    });
    this.emitUpdated(incident);
    return incident;
  }

  async assign(id: string, assigneeId: string | null, actor: AuthUser): Promise<Incident> {
    let assignee: { id: Types.ObjectId; name: string } | null = null;
    if (assigneeId) {
      const user = await UserModel.findById(assigneeId).lean();
      if (!user) throw notFound('Assignee');
      if (user.role === 'VIEWER') throw new AppError('VALIDATION_ERROR', 'Viewers cannot be assigned incidents');
      assignee = { id: user._id, name: user.name };
    }
    const doc = await IncidentModel.findOneAndUpdate({ _id: id }, { $set: { assignee } }, { returnDocument: 'after' }).lean();
    if (!doc) throw notFound('Incident');
    const incident = toIncidentDto(doc as unknown as Lean);
    await addTimelineEvent(id, {
      stage: 'INCIDENT',
      type: 'incident.assigned',
      message: assignee ? `Assigned to ${assignee.name}` : 'Unassigned',
      actor: actorLabel(actor),
    });
    this.emitUpdated(incident);
    return incident;
  }

  /** Closes a RESOLVED or ESCALATED incident through the state machine. */
  async close(id: string, resolutionNotes: string, actor: AuthUser): Promise<Incident> {
    const current = await this.getLean(id);
    const from = current.status as IncidentStatus;
    if (!isAllowedTransition(from, 'CLOSED')) {
      throw new AppError('ILLEGAL_TRANSITION', `Cannot close an incident in status ${from}`);
    }
    const notes = redactText(resolutionNotes);
    if (this.deps.transitions) {
      await this.deps.transitions.transition(id, 'CLOSED', notes, actorLabel(actor));
    } else {
      const res = await IncidentModel.updateOne({ _id: id, status: from }, { $set: { status: 'CLOSED' } });
      if (res.modifiedCount !== 1) throw new AppError('CONFLICT', 'Incident status changed concurrently, retry');
      await addTimelineEvent(id, {
        stage: 'LEARN',
        type: 'incident.transitioned',
        message: `${from} → CLOSED`,
        actor: actorLabel(actor),
        data: { from, to: 'CLOSED' },
      });
    }
    const doc = await IncidentModel.findOneAndUpdate(
      { _id: id },
      { $set: { resolutionNotes: notes, closedAt: new Date() } },
      { returnDocument: 'after' },
    ).lean();
    const incident = toIncidentDto(doc as unknown as Lean);
    this.emitUpdated(incident, from);
    return incident;
  }

  /** Stores human feedback, then calls the learning hook (memory correction / re-retain). */
  async feedback(id: string, input: FeedbackInput, actor: AuthUser): Promise<Incident> {
    const entry = {
      userId: new Types.ObjectId(actor.id),
      userName: actor.name,
      confirmed: input.confirmed,
      correctedRootCause: input.correctedRootCause ? redactText(input.correctedRootCause) : null,
      recommendationHelpful: input.recommendationHelpful ?? null,
      notes: input.notes ? redactText(input.notes) : null,
      at: new Date(),
    };
    const doc = await IncidentModel.findOneAndUpdate({ _id: id }, { $push: { feedback: entry } }, { returnDocument: 'after' }).lean();
    if (!doc) throw notFound('Incident');
    const incident = toIncidentDto(doc as unknown as Lean);
    await addTimelineEvent(id, {
      stage: 'LEARN',
      type: input.confirmed ? 'feedback.confirmed' : 'feedback.corrected',
      message: input.confirmed
        ? `${actor.name} confirmed the root cause`
        : `${actor.name} corrected the root cause${entry.correctedRootCause ? `: ${entry.correctedRootCause}` : ''}`,
      actor: actorLabel(actor),
      data: { recommendationHelpful: entry.recommendationHelpful },
    });
    if (this.deps.learning) {
      await this.deps.learning.onFeedback(incident, { ...input, ...(entry.correctedRootCause ? { correctedRootCause: entry.correctedRootCause } : {}) }, actor);
    }
    return incident;
  }

  /** Full incident report: incident, timeline, investigations, recovery attempts, approvals. */
  async report(id: string): Promise<Record<string, unknown>> {
    const detail = await this.get(id);
    const [investigations, recoveries, approvals] = await Promise.all([
      InvestigationReportModel.find({ incidentId: id }).sort({ startedAt: 1 }).lean(),
      RecoveryActionModel.find({ incidentId: id }).sort({ createdAt: 1 }).lean(),
      ApprovalModel.find({ incidentId: id }).sort({ createdAt: 1 }).lean(),
    ]);
    const hidden = ['createdAt', 'updatedAt', 'applicationId', 'requestedById', 'decidedById', 'recoveryActionId'];
    return {
      incident: detail,
      investigations: investigations.map((r) => leanToDto(r as unknown as Lean, ['createdAt', 'updatedAt'])),
      recoveryActions: recoveries.map((r) => leanToDto(r as unknown as Lean, hidden)),
      approvals: approvals.map((a) => leanToDto(a as unknown as Lean, hidden.filter((h) => h !== 'createdAt'))),
      generatedAt: new Date().toISOString(),
    };
  }

  /** CSV export of the filtered incident list (max 5000 rows). */
  async exportCsv(q: IncidentListQuery): Promise<string> {
    const docs = await IncidentModel.find(this.buildFilter(q)).sort({ createdAt: -1 }).limit(5000).lean();
    const header = ['number', 'application', 'title', 'category', 'severity', 'status', 'detectedAt', 'resolvedAt', 'mttrMs', 'rootCause', 'recommendedAction'];
    const rows = docs.map((raw) => {
      const d = toIncidentDto(raw as unknown as Lean);
      const mttr = d.resolvedAt ? new Date(d.resolvedAt).getTime() - new Date(d.failureStartedAt ?? d.detectedAt).getTime() : '';
      return [d.number, d.applicationName, d.title, d.category, d.severity, d.status, d.detectedAt, d.resolvedAt, mttr, d.rootCause, d.recommendedAction]
        .map(csvCell)
        .join(',');
    });
    return [header.join(','), ...rows].join('\r\n') + '\r\n';
  }
}

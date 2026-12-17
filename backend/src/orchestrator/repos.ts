/**
 * Mongo implementations of the engine ports (healing, AI/memory, detection, monitoring).
 * All writes are atomic single-document operations (no transactions: local Mongo is standalone).
 */
import { Types } from 'mongoose';
import type {
  Approval,
  InvestigationReport,
  LogEvent,
  MetricEvent,
  RecoveryAction,
} from '@phoenix/shared';
import type {
  ApprovalDecisionPatch,
  ApprovalRepo,
  ExecutionRepo,
  IncidentRepo,
  IncidentState,
  IncidentStatusPatch,
  LockRepo,
  NewApproval,
  NewRecoveryAction,
  RecoveryActionPatch,
  TimelineEntry,
  TimelineSink,
} from '../actions/ports';
import type { ReportRepo } from '../agents/investigationAgent';
import type { DetectionRepo, RecentDeployment } from '../engines/detectionEngine';
import type { EvidenceRepo } from '../integrations/ai/types';
import type {
  MemoryMirrorRecord,
  MemoryMirrorRepo,
  RetainJob,
  RetainQueue,
} from '../integrations/memory/types';
import { enqueue } from '../jobs/queue';
import {
  ApplicationLogModel,
  ApprovalModel,
  ConfigSnapshotModel,
  DeploymentEventModel,
  ExecutionLockModel,
  IncidentMemoryModel,
  IncidentModel,
  InvestigationReportModel,
  MonitoringMetricModel,
  RecoveryActionModel,
  leanToDto,
} from '../models';
import { addTimelineEvent, toApprovalDto } from '../services';
import { redact } from '../security/redact';
import { isSuspiciousLine } from '../security/promptGuard';

type Lean = Record<string, unknown>;
const isDup = (err: unknown) => (err as { code?: number }).code === 11000;
const oid = (id: string) => new Types.ObjectId(id);
const validId = (id: string) => Types.ObjectId.isValid(id);

export const toRecoveryDto = (d: Lean): RecoveryAction => {
  const r = leanToDto<RecoveryAction & { applicationId?: string }>(d);
  delete r.applicationId;
  return r;
};

const toIncidentState = (d: Lean): IncidentState => {
  const x = leanToDto<IncidentState>(d);
  return {
    id: x.id,
    number: x.number,
    applicationId: String(x.applicationId),
    applicationName: x.applicationName,
    status: x.status,
    category: x.category,
    severity: x.severity,
    resolvedAt: x.resolvedAt ?? null,
    closedAt: x.closedAt ?? null,
  };
};

export const lockRepo: LockRepo = {
  async acquire(key, owner, ttlMs, now) {
    try {
      const res = await ExecutionLockModel.findOneAndUpdate(
        { _id: key, $or: [{ expiresAt: { $lte: now } }, { owner }] },
        { $set: { owner, expiresAt: new Date(now.getTime() + ttlMs) } },
        { upsert: true, returnDocument: 'after' },
      ).lean();
      return res?.owner === owner;
    } catch (err) {
      if (isDup(err)) return false;
      throw err;
    }
  },
  async release(key, owner) {
    await ExecutionLockModel.deleteOne({ _id: key, owner });
  },
};

export function createExecutionRepo(
  applicationIdOf: (incidentId: string) => Promise<string | null>,
): ExecutionRepo {
  return {
    async create(record: NewRecoveryAction) {
      try {
        const applicationId = await applicationIdOf(record.incidentId);
        const doc = await RecoveryActionModel.create({
          ...record,
          applicationId: applicationId ?? undefined,
        });
        return toRecoveryDto(doc.toObject() as unknown as Lean);
      } catch (err) {
        if (isDup(err)) return null;
        throw err;
      }
    },
    async update(id: string, patch: RecoveryActionPatch) {
      const d = await RecoveryActionModel.findByIdAndUpdate(
        id,
        { $set: patch },
        { returnDocument: 'after' },
      ).lean();
      return d ? toRecoveryDto(d as Lean) : null;
    },
    async findById(id) {
      if (!validId(id)) return null;
      const d = await RecoveryActionModel.findById(id).lean();
      return d ? toRecoveryDto(d as Lean) : null;
    },
    async listByIncident(incidentId) {
      const docs = await RecoveryActionModel.find({ incidentId: oid(incidentId) })
        .sort({ attempt: 1, startedAt: 1 })
        .lean();
      return docs.map((d) => toRecoveryDto(d as Lean));
    },
  };
}

export const approvalRepo: ApprovalRepo = {
  async create(a: NewApproval) {
    const doc = await ApprovalModel.create({ ...a, applicationId: undefined });
    return toApprovalDto(doc.toObject() as unknown as Lean);
  },
  async findById(id) {
    if (!validId(id)) return null;
    const d = await ApprovalModel.findById(id).lean();
    return d ? toApprovalDto(d as Lean) : null;
  },
  async decideIfPending(id: string, patch: ApprovalDecisionPatch) {
    const d = await ApprovalModel.findOneAndUpdate(
      { _id: id, status: 'PENDING' },
      { $set: patch },
      { returnDocument: 'after' },
    ).lean();
    return d ? toApprovalDto(d as Lean) : null;
  },
  async listPendingExpiredBefore(now) {
    const docs = await ApprovalModel.find({ status: 'PENDING', expiresAt: { $lte: now } }).lean();
    return docs.map((d) => toApprovalDto(d as Lean));
  },
};

export const incidentRepo: IncidentRepo = {
  async findById(id) {
    if (!validId(id)) return null;
    const d = await IncidentModel.findById(id).lean();
    return d ? toIncidentState(d as Lean) : null;
  },
  async updateStatusIfCurrent(id, from, to, patch: IncidentStatusPatch = {}) {
    const d = await IncidentModel.findOneAndUpdate(
      { _id: id, status: from },
      { $set: { status: to, ...patch } },
      { returnDocument: 'after' },
    ).lean();
    return d ? toIncidentState(d as Lean) : null;
  },
  async addRecoveryAttempt(id, recoveryActionId) {
    await IncidentModel.updateOne(
      { _id: id },
      { $addToSet: { recoveryAttemptIds: oid(recoveryActionId) } },
    );
  },
};

/** Persists to the incident timeline (before any broadcast). */
export const timelineSink: TimelineSink = {
  async append(e: TimelineEntry) {
    await addTimelineEvent(e.incidentId, {
      stage: e.stage,
      type: e.type,
      message: e.message,
      actor: e.actor,
      data: e.data,
    });
  },
};

export const reportRepo: ReportRepo = {
  async save(report: InvestigationReport) {
    const { id, ...rest } = report;
    await InvestigationReportModel.findByIdAndUpdate(
      id,
      { $set: rest },
      { upsert: true, setDefaultsOnInsert: true },
    );
  },
};

export function toReportDto(d: Lean): InvestigationReport {
  return leanToDto<InvestigationReport>(d);
}

/** Checks that `<kind>:<id>` evidence refs exist in the DB (spec §8). */
export const evidenceRepo: EvidenceRepo = {
  async existing(refs) {
    const byKind = new Map<string, string[]>();
    for (const r of refs) {
      const [kind, id] = r.split(':');
      if (!kind || !id || !validId(id)) continue;
      byKind.set(kind, [...(byKind.get(kind) ?? []), id]);
    }
    const models: Record<
      string,
      {
        find: (f: object) => {
          select: (s: string) => { lean: () => Promise<Array<{ _id: unknown }>> };
        };
      }
    > = {
      log: ApplicationLogModel as never,
      metric: MonitoringMetricModel as never,
      deploy: DeploymentEventModel as never,
      config: ConfigSnapshotModel as never,
      incident: IncidentModel as never,
      memory: IncidentMemoryModel as never,
    };
    const found = new Set<string>();
    await Promise.all(
      [...byKind].map(async ([kind, ids]) => {
        const m = models[kind];
        if (!m) return;
        const docs = await m
          .find({ _id: { $in: ids.map(oid) } })
          .select('_id')
          .lean();
        for (const d of docs) found.add(`${kind}:${String(d._id)}`);
      }),
    );
    return found;
  },
};

export const memoryMirrorRepo: MemoryMirrorRepo = {
  async upsert(record: MemoryMirrorRecord) {
    const { id: _id, ...rest } = record;
    const d = await IncidentMemoryModel.findOneAndUpdate(
      { incidentId: oid(record.incidentId) },
      { $set: rest },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    ).lean();
    return leanToDto<MemoryMirrorRecord & { id: string }>(d as Lean);
  },
  async findByApplication(applicationId) {
    const docs = await IncidentMemoryModel.find({ applicationId: oid(applicationId) })
      .select('+embedding')
      .lean();
    return docs.map((d) => leanToDto<MemoryMirrorRecord & { id: string }>(d as Lean));
  },
  async findByIncidentIds(ids) {
    const docs = await IncidentMemoryModel.find({
      incidentId: { $in: ids.filter(validId).map(oid) },
    })
      .select('+embedding')
      .lean();
    return docs.map((d) => leanToDto<MemoryMirrorRecord & { id: string }>(d as Lean));
  },
};

export const RETAIN_JOB = 'memory.retain-replay';
export const retainQueue: RetainQueue = {
  async enqueue(job: RetainJob) {
    await enqueue(RETAIN_JOB, job as unknown as Record<string, unknown>, {
      idempotencyKey: `retain:${job.input.incidentId}:${job.input.outcome}:${Date.now()}`,
    });
  },
};

export const detectionRepo: DetectionRepo = {
  async findOpenIncidentByFingerprint(fingerprint) {
    const d = await IncidentModel.findOne({ fingerprint, status: { $nin: ['RESOLVED', 'CLOSED'] } })
      .select('_id')
      .lean();
    return d ? { id: String(d._id) } : null;
  },
  async lastResolvedAt(fingerprint) {
    const d = await IncidentModel.findOne({ fingerprint, resolvedAt: { $ne: null } })
      .sort({ resolvedAt: -1 })
      .select('resolvedAt')
      .lean();
    return (d?.resolvedAt as Date | undefined) ?? null;
  },
  async findRecentDeployment(applicationId, since): Promise<RecentDeployment | null> {
    if (!validId(applicationId)) return null;
    const d = await DeploymentEventModel.findOne({
      applicationId: oid(applicationId),
      deployedAt: { $gte: since },
    })
      .sort({ deployedAt: -1 })
      .lean();
    if (!d) return null;
    return {
      id: String(d._id),
      version: d.version,
      previousVersion: d.previousVersion ?? null,
      deployedAt: (d.deployedAt as Date).toISOString(),
    } as RecentDeployment;
  },
  async attachEvidence(incidentId, failure) {
    await IncidentModel.updateOne(
      { _id: incidentId },
      { $addToSet: { evidenceRefs: { $each: failure.evidenceRefs } } },
    );
  },
};

/** Stores a metric; returns its id for evidence refs. */
export async function storeMetric(m: MetricEvent): Promise<string> {
  const doc = await MonitoringMetricModel.create({ ...m, timestamp: new Date(m.timestamp) });
  return String(doc._id);
}

/** Redacts, flags suspicious lines, stores logs; returns stored count of redactions. */
export async function storeLogs(
  logs: LogEvent[],
  onRedactions?: (n: number) => void,
): Promise<number> {
  if (logs.length === 0) return 0;
  let total = 0;
  const docs = logs.map((l) => {
    const r = redact(l.message);
    total += r.count;
    return {
      ...l,
      message: r.text,
      timestamp: new Date(l.timestamp),
      suspicious: isSuspiciousLine(l.message),
      redactions: r.count,
    };
  });
  await ApplicationLogModel.insertMany(docs, { ordered: false });
  if (total && onRedactions) onRedactions(total);
  return total;
}

export type { Approval };

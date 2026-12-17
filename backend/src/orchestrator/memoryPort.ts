/**
 * MemoryPort for the core API (spec §10): Hindsight recall/reflect via the MemoryEngine, with the
 * Mongo mirror for listing and statistics.
 */
import { Types } from 'mongoose';
import {
  ACTION_IDS,
  type Category,
  type LearningCurve,
  type MemoryRecall,
  type MemoryRecord,
  type MemoryStatistics,
} from '@phoenix/shared';
import { buildLearningCurve, actionEffectiveness, outcomeCounts } from '../engines/learningEngine';
import type { MemoryEngine } from '../engines/memoryEngine';
import {
  ApplicationModel,
  IncidentMemoryModel,
  IncidentModel,
  InvestigationReportModel,
  leanToDto,
} from '../models';
import type { MemoryPort } from '../services';
import { AppError, notFound } from '../middleware/errors';
import { toReportDto } from './repos';

type Lean = Record<string, unknown>;
const oid = (id: string) => new Types.ObjectId(id);

const MIRROR_HIDDEN = [
  'embedding',
  'content',
  'tags',
  'bankId',
  'hindsightDocumentId',
  'retainedToHindsight',
  'retainAttempts',
  'lastRetainError',
  'fingerprint',
  'confidence',
  'updatedAt',
];
export const toMemoryRecord = (d: Lean): MemoryRecord => {
  const r = leanToDto<MemoryRecord & { embeddingModel?: string; embeddingVersion?: string }>(
    d,
    MIRROR_HIDDEN,
  );
  return {
    ...r,
    confirmedRootCause: r.confirmedRootCause ?? null,
    recoveryAction: r.recoveryAction ?? null,
    resolutionTimeMs: r.resolutionTimeMs ?? null,
    embeddingModel: r.embeddingModel ?? 'hash',
    embeddingVersion: r.embeddingVersion ?? '1',
    verification: r.verification ?? { before: null, after: null },
  };
};

export function createMemoryPort(engine: MemoryEngine): MemoryPort {
  return {
    async list(q) {
      const filter: Record<string, unknown> = {};
      if (q.category) filter.category = q.category;
      if (q.outcome) filter.outcome = q.outcome;
      if (q.applicationId) filter.applicationId = oid(q.applicationId);
      const [docs, total] = await Promise.all([
        IncidentMemoryModel.find(filter)
          .sort({ createdAt: -1 })
          .skip((q.page - 1) * q.limit)
          .limit(q.limit)
          .lean(),
        IncidentMemoryModel.countDocuments(filter),
      ]);
      return {
        items: docs.map((d) => toMemoryRecord(d as Lean)),
        page: q.page,
        limit: q.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / q.limit)),
      };
    },
    async get(id) {
      if (!Types.ObjectId.isValid(id)) return null;
      const d = await IncidentMemoryModel.findById(id).lean();
      return d ? toMemoryRecord(d as Lean) : null;
    },
    /** Recall across every application's bank, merged by recall order. */
    async search(input) {
      const apps = await ApplicationModel.find().select('_id').lean();
      const recalls = await Promise.all(
        apps.map((a) =>
          engine.recall({
            applicationId: String(a._id),
            category: (input.category ?? 'UNKNOWN') as Category,
            query: input.query,
            allowedActions: ACTION_IDS,
          }),
        ),
      );
      const first = recalls[0];
      const matches = recalls
        .flatMap((r) => r.matches)
        .sort((a, b) => a.rank - b.rank || (b.similarity ?? 0) - (a.similarity ?? 0))
        .slice(0, input.topK)
        .map((m, i) => ({ ...m, rank: i }));
      const result: MemoryRecall = {
        backend: recalls.some((r) => r.backend === 'hindsight') ? 'hindsight' : 'local-fallback',
        bankId: recalls.length === 1 ? (first?.bankId ?? null) : null,
        query: input.query,
        matches,
        latencyMs: Math.max(0, ...recalls.map((r) => r.latencyMs ?? 0)),
        fallbackReason: recalls.find((r) => r.fallbackReason)?.fallbackReason ?? null,
      };
      return result;
    },
    async statistics(): Promise<MemoryStatistics> {
      const [records, status, banks] = await Promise.all([
        IncidentMemoryModel.find().select('category outcome recoveryAction').lean(),
        engine.status(),
        IncidentMemoryModel.distinct('applicationId'),
      ]);
      const byCat = new Map<string, number>();
      for (const r of records) byCat.set(r.category, (byCat.get(r.category) ?? 0) + 1);
      return {
        backend: status.backend,
        hindsightReachable: status.hindsightReachable,
        banks: banks.length,
        total: records.length,
        byOutcome: outcomeCounts(records as never),
        byCategory: [...byCat]
          .map(([category, count]) => ({ category: category as Category, count }))
          .sort((a, b) => b.count - a.count),
        actionPerformance: actionEffectiveness(records as never),
      };
    },
    async runbook(applicationId, opts) {
      const app = await ApplicationModel.findById(applicationId).select('name').lean();
      if (!app) throw notFound('Application');
      return engine.learnedRunbook({ applicationId, applicationName: app.name }, opts);
    },
    async learningCurve(incidentId): Promise<LearningCurve> {
      const inc = await IncidentModel.findById(incidentId).lean();
      if (!inc) throw notFound('Incident');
      const peers = await IncidentModel.find({ fingerprint: inc.fingerprint })
        .sort({ detectedAt: 1 })
        .limit(50)
        .lean();
      const ids = peers.map((p) => p._id);
      const [reports, mems] = await Promise.all([
        InvestigationReportModel.find({ incidentId: { $in: ids }, status: 'COMPLETED' })
          .sort({ startedAt: 1 })
          .lean(),
        IncidentMemoryModel.find({ incidentId: { $in: ids } })
          .select('incidentId outcome')
          .lean(),
      ]);
      // Prefer the report that drove the lifecycle (the incident's reportId), else the latest.
      const reportFor = (p: Lean) => {
        const own = reports.filter((r) => String(r.incidentId) === String(p._id));
        const driving = own.find((r) => String(r._id) === String(p.reportId));
        const r = driving ?? own[own.length - 1];
        return r ? toReportDto(r as Lean) : null;
      };
      return buildLearningCurve({
        fingerprint: inc.fingerprint,
        applicationName: inc.applicationName,
        category: inc.category as Category,
        entries: peers.map((p) => ({
          incident: {
            id: String(p._id),
            number: p.number,
            detectedAt: (p.detectedAt as Date).toISOString(),
          },
          report: reportFor(p as Lean),
          mttrMs: p.resolvedAt
            ? (p.resolvedAt as Date).getTime() - (p.detectedAt as Date).getTime()
            : null,
          outcome:
            (mems.find((m) => String(m.incidentId) === String(p._id))?.outcome as never) ?? null,
        })),
      });
    },
    async similar(incidentId) {
      const inc = await IncidentModel.findById(incidentId).lean();
      if (!inc) throw notFound('Incident');
      const report = inc.reportId
        ? await InvestigationReportModel.findById(inc.reportId).lean()
        : null;
      const memory = report ? toReportDto(report as Lean).memory : null;
      if (memory) return memory;
      if (!inc.applicationId) throw new AppError('NOT_FOUND', 'No memory for this incident');
      return engine.recall({
        applicationId: String(inc.applicationId),
        category: inc.category as Category,
        query: `${inc.category} ${inc.title} ${inc.description ?? ''}`,
        allowedActions: ACTION_IDS,
      });
    },
  };
}

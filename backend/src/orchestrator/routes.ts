/**
 * Lead-owned routes (spec §19): AI, healing, simulation and monitoring. Core routes live in
 * routes/index.ts. Every route is authenticated, RBAC-guarded and Zod-validated.
 */
import { Router, type ErrorRequestHandler } from 'express';
import { Types } from 'mongoose';
import { z } from 'zod';
import {
  ACTION_IDS,
  FAULT_SCENARIOS,
  INGEST_TOKEN_HEADER,
  investigateRequestSchema,
  memoryModeSchema,
  metricsQuerySchema,
  objectIdSchema,
  paginationQuerySchema,
  triggerSimulationSchema,
  type Scenario,
} from '@phoenix/shared';
import { HealingError } from '../actions/errors';
import type { ActionRegistry } from '../actions/actionRegistry';
import type { AIService } from '../integrations/ai/aiService';
import type { MemoryEngine } from '../engines/memoryEngine';
import type { MonitoringEngine } from '../engines/monitoringEngine';
import { authenticate, requirePermission } from '../middleware/auth';
import { AppError, notFound } from '../middleware/errors';
import type { RateLimitOptions } from '../middleware/rateLimit';
import { createRateLimiters } from '../middleware/rateLimit';
import { validate } from '../middleware/validate';
import { audit } from '../middleware/audit';
import type { RequestHandler } from 'express';

/** Appends a tamper-evident audit entry for the request (after validation). */
const auditMw =
  (action: string): RequestHandler =>
  (req, _res, next) => {
    const target = (req.params.incidentId ?? req.params.actionId ?? null) as string | null;
    audit(req, action, target, { body: req.body as Record<string, unknown> }).then(
      () => next(),
      next,
    );
  };
import {
  ApplicationLogModel,
  ApplicationModel,
  InvestigationReportModel,
  MonitoringMetricModel,
  RecoveryActionModel,
  leanToDto,
} from '../models';
import type { CoreServices } from '../services';
import { toApplicationDto } from '../services';
import type { Orchestrator } from './orchestrator';
import { toRecoveryDto, toReportDto } from './repos';
import type { Simulation } from './simulation';

type Lean = Record<string, unknown>;
const oid = (id: string) => new Types.ObjectId(id);

/** Reference catalogue of the ShopNest fault scenarios (describes the demo app; not incident data). */
export const SCENARIOS: Scenario[] = [
  {
    id: 'FAILED_DEPLOYMENT',
    name: 'Database failure after deploy',
    description: 'Deploys v2.3.1, then checkout DB calls time out (ECONNTIMEOUT).',
    expectedCategory: 'DATABASE',
    fixedBy: ['ROLLBACK_DEPLOYMENT'],
  },
  {
    id: 'DB_TIMEOUT',
    name: 'Database timeout',
    description: 'Checkout DB calls hang and time out; checkout returns 500.',
    expectedCategory: 'DATABASE',
    fixedBy: ['ROLLBACK_DEPLOYMENT'],
  },
  {
    id: 'HTTP_500',
    name: 'HTTP 500 errors',
    description: 'A share of API requests fail with 500.',
    expectedCategory: 'HTTP_ERRORS',
    fixedBy: ['RESTART_SERVICE'],
  },
  {
    id: 'SLOW_API',
    name: 'Slow API',
    description: 'Injected latency on product and checkout endpoints.',
    expectedCategory: 'LATENCY',
    fixedBy: ['RESTART_SERVICE', 'RETRY_API'],
  },
  {
    id: 'SERVER_UNAVAILABLE',
    name: 'Server unavailable',
    description: 'Health and API endpoints refuse requests.',
    expectedCategory: 'AVAILABILITY',
    fixedBy: ['RESTART_SERVICE'],
  },
  {
    id: 'HIGH_CPU',
    name: 'High CPU',
    description: 'Bounded busy-loop worker (auto-stops after 120s).',
    expectedCategory: 'CPU',
    fixedBy: ['RESTART_SERVICE'],
  },
  {
    id: 'HIGH_MEMORY',
    name: 'High memory',
    description: 'Bounded buffer allocation, capped and auto-released.',
    expectedCategory: 'MEMORY',
    fixedBy: ['RESTART_SERVICE'],
  },
  {
    id: 'INVALID_CONFIG',
    name: 'Invalid configuration',
    description: 'A bad config snapshot is applied; the service degrades.',
    expectedCategory: 'CONFIGURATION',
    fixedBy: ['RESTORE_CONFIGURATION'],
  },
];

export interface LeadRouterDeps {
  jwtSecret: string;
  services: CoreServices;
  orchestrator: Orchestrator;
  ai: AIService;
  memory: MemoryEngine;
  registry: ActionRegistry;
  monitoring: MonitoringEngine;
  simulation: Simulation;
  embeddingProvider: string;
  vectorSearch: boolean;
  rateLimit?: RateLimitOptions;
}

export function createLeadRouter(d: LeadRouterDeps): Router {
  const r = Router();
  const auth = authenticate(d.jwtSecret);
  const can = requirePermission;
  const limits = createRateLimiters(d.rateLimit);
  const incidentParam = z.object({ incidentId: objectIdSchema });

  // ── Monitoring ──────────────────────────────────────────────────────────
  r.post('/monitoring/events', limits.ingest, async (req, res) => {
    const token = req.header(INGEST_TOKEN_HEADER);
    const app = await d.services.applications.findByIngestToken(token);
    if (!app) throw new AppError('UNAUTHENTICATED', 'Invalid ingest token');
    const result = await d.monitoring.ingest(req.body, app.id);
    res.status(202).json(result);
  });
  r.get(
    '/monitoring/metrics',
    auth,
    can('incidents:read'),
    validate({ query: metricsQuerySchema }),
    async (req, res) => {
      const q = req.query as unknown as z.infer<typeof metricsQuerySchema>;
      const filter: Record<string, unknown> = {};
      if (q.applicationId) filter.applicationId = oid(q.applicationId);
      if (q.from || q.to)
        filter.timestamp = {
          ...(q.from ? { $gte: new Date(q.from) } : {}),
          ...(q.to ? { $lte: new Date(q.to) } : {}),
        };
      const docs = await MonitoringMetricModel.find(filter)
        .sort({ timestamp: -1 })
        .limit(q.limit)
        .lean();
      res.json({ items: docs.reverse().map((m) => leanToDto(m as Lean)) });
    },
  );
  r.get('/monitoring/health', auth, can('incidents:read'), async (_req, res) => {
    const apps = await ApplicationModel.find().select('name status lastCheckedAt').lean();
    const byStatus = { HEALTHY: 0, DEGRADED: 0, UNHEALTHY: 0, UNKNOWN: 0 } as Record<
      string,
      number
    >;
    for (const a of apps)
      byStatus[a.status ?? 'UNKNOWN'] = (byStatus[a.status ?? 'UNKNOWN'] ?? 0) + 1;
    res.json({
      total: apps.length,
      byStatus,
      applications: apps.map((a) => ({
        id: String(a._id),
        name: a.name,
        status: a.status ?? 'UNKNOWN',
        lastCheckedAt: a.lastCheckedAt ? (a.lastCheckedAt as Date).toISOString() : null,
      })),
    });
  });
  r.get(
    '/monitoring/applications/:id',
    auth,
    can('incidents:read'),
    validate({ params: z.object({ id: objectIdSchema }) }),
    async (req, res) => {
      const id = String(req.params.id);
      const app = await ApplicationModel.findById(id).lean();
      if (!app) throw notFound('Application');
      const [metrics, logs] = await Promise.all([
        MonitoringMetricModel.find({ applicationId: oid(id) })
          .sort({ timestamp: -1 })
          .limit(120)
          .lean(),
        ApplicationLogModel.find({ applicationId: oid(id) })
          .sort({ timestamp: -1 })
          .limit(100)
          .lean(),
      ]);
      res.json({
        application: toApplicationDto(app as never),
        metrics: metrics.reverse().map((m) => leanToDto(m as Lean)),
        logs: logs.reverse().map((l) => leanToDto(l as Lean)),
      });
    },
  );
  r.get(
    '/monitoring/logs',
    auth,
    can('incidents:read'),
    validate({
      query: z.object({
        applicationId: objectIdSchema.optional(),
        limit: z.coerce.number().int().min(1).max(500).default(200),
        suspicious: z.enum(['true', 'false']).optional(),
      }),
    }),
    async (req, res) => {
      const q = req.query as unknown as {
        applicationId?: string;
        limit: number;
        suspicious?: string;
      };
      const filter: Record<string, unknown> = {};
      if (q.applicationId) filter.applicationId = oid(q.applicationId);
      if (q.suspicious) filter.suspicious = q.suspicious === 'true';
      const logs = await ApplicationLogModel.find(filter)
        .sort({ timestamp: -1 })
        .limit(q.limit)
        .lean();
      res.json({ items: logs.reverse().map((l) => leanToDto(l as Lean)) });
    },
  );

  // ── AI ──────────────────────────────────────────────────────────────────
  r.get('/ai/status', auth, async (_req, res) => {
    const mem = await d.memory.status();
    res.json({
      ...d.ai.status({
        ...mem,
        embeddingProvider: d.embeddingProvider,
        vectorSearch: d.vectorSearch,
      }),
      memoryMode: d.orchestrator.memoryMode,
    });
  });
  r.put(
    '/ai/memory-mode',
    auth,
    can('simulation:run'),
    validate({ body: z.strictObject({ memoryMode: memoryModeSchema }) }),
    auditMw('ai.memory-mode'),
    (req, res) => {
      d.orchestrator.memoryMode = (req.body as { memoryMode: 'ON' | 'OFF' }).memoryMode;
      res.json({ memoryMode: d.orchestrator.memoryMode });
    },
  );
  r.post(
    '/ai/investigate/:incidentId',
    limits.ai,
    auth,
    can('ai:investigate'),
    validate({ params: incidentParam, body: investigateRequestSchema }),
    async (req, res) => {
      const incidentId = String(req.params.incidentId);
      const { memoryMode } = req.body as { memoryMode: 'ON' | 'OFF' };
      const state = await d.orchestrator.state(incidentId);
      const report = await d.orchestrator.investigate(
        incidentId,
        memoryMode,
        state.status === 'DETECTED',
      );
      res.json(report);
    },
  );
  r.get(
    '/ai/investigation/:incidentId',
    auth,
    can('incidents:read'),
    validate({ params: incidentParam }),
    async (req, res) => {
      const doc = await InvestigationReportModel.findOne({
        incidentId: oid(String(req.params.incidentId)),
      })
        .sort({ startedAt: -1 })
        .lean();
      if (!doc) throw notFound('Investigation');
      res.json(toReportDto(doc as Lean));
    },
  );
  r.get(
    '/ai/compare/:incidentId',
    auth,
    can('incidents:read'),
    validate({ params: incidentParam }),
    async (req, res) => {
      res.json(await d.orchestrator.compare(String(req.params.incidentId)));
    },
  );

  // ── Healing ─────────────────────────────────────────────────────────────
  r.get('/healing/actions', auth, can('incidents:read'), (_req, res) => {
    res.json({ items: d.registry.definitions() });
  });
  r.post(
    '/healing/propose/:incidentId',
    auth,
    can('approvals:decide'),
    validate({
      params: incidentParam,
      body: z.strictObject({
        actionId: z.enum(ACTION_IDS),
        reason: z.string().trim().min(3).max(1000).optional(),
      }),
    }),
    auditMw('healing.propose'),
    async (req, res) => {
      const body = req.body as { actionId: (typeof ACTION_IDS)[number]; reason?: string };
      const outcome = await d.orchestrator.proposeManual(
        String(req.params.incidentId),
        body.actionId,
        body.reason ?? `Proposed by ${req.user?.name}`,
        req.user?.id ?? 'unknown',
      );
      res.json({ kind: outcome.kind, decision: outcome.decision });
    },
  );
  /** Re-runs the full policy on the server: executes only if policy allows, else requests approval. */
  r.post(
    '/healing/execute/:actionId',
    auth,
    can('approvals:decide'),
    validate({
      params: z.object({ actionId: z.enum(ACTION_IDS) }),
      body: z.strictObject({ incidentId: objectIdSchema }),
    }),
    auditMw('healing.execute'),
    async (req, res) => {
      const outcome = await d.orchestrator.proposeManual(
        (req.body as { incidentId: string }).incidentId,
        req.params.actionId as (typeof ACTION_IDS)[number],
        `Manual execution requested by ${req.user?.name}`,
        req.user?.id ?? 'unknown',
      );
      res.json({ kind: outcome.kind, decision: outcome.decision });
    },
  );
  r.get(
    '/healing/history',
    auth,
    can('incidents:read'),
    validate({ query: paginationQuerySchema.extend({ incidentId: objectIdSchema.optional() }) }),
    async (req, res) => {
      const q = req.query as unknown as { page: number; limit: number; incidentId?: string };
      const filter = q.incidentId ? { incidentId: oid(q.incidentId) } : {};
      const [docs, total] = await Promise.all([
        RecoveryActionModel.find(filter)
          .sort({ startedAt: -1, _id: -1 })
          .skip((q.page - 1) * q.limit)
          .limit(q.limit)
          .lean(),
        RecoveryActionModel.countDocuments(filter),
      ]);
      res.json({
        items: docs.map((x) => toRecoveryDto(x as Lean)),
        page: q.page,
        limit: q.limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / q.limit)),
      });
    },
  );

  // ── Simulation ──────────────────────────────────────────────────────────
  r.get('/simulation/scenarios', auth, (_req, res) => {
    res.json({
      items: SCENARIOS.filter((s) => (FAULT_SCENARIOS as readonly string[]).includes(s.id)),
    });
  });
  r.post(
    '/simulation/trigger',
    limits.simulation,
    auth,
    can('simulation:run'),
    validate({ body: triggerSimulationSchema }),
    auditMw('simulation.trigger'),
    async (req, res) => {
      const state = await d.simulation.trigger(req.body as z.infer<typeof triggerSimulationSchema>);
      res.status(202).json({ ok: true, state });
    },
  );
  r.post(
    '/simulation/reset',
    limits.simulation,
    auth,
    can('simulation:run'),
    auditMw('simulation.reset'),
    async (_req, res) => {
      res.json({ ok: true, ...(await d.simulation.reset()) });
    },
  );
  r.get('/simulation/state', auth, can('incidents:read'), async (_req, res) => {
    res.json(await d.simulation.state());
  });

  return r;
}

/** Maps healing-domain errors onto the API error shape (mounted before the error handler). */
export const domainErrorMapper: ErrorRequestHandler = (err, _req, _res, next) => {
  if (err instanceof HealingError)
    return next(new AppError(err.code, err.message, err.details, err.httpStatus));
  const e = err as { status?: number; code?: string; message?: string };
  if (e?.status === 404 && e.code === 'NOT_FOUND')
    return next(new AppError('NOT_FOUND', e.message ?? 'Not found'));
  if (err instanceof Error && /already running/.test(err.message))
    return next(new AppError('CONFLICT', err.message));
  next(err);
};

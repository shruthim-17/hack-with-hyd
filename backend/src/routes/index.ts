/**
 * Core API router (spec §19). Mount with `app.use('/api', createApiRouter(deps))`.
 * Paths match API_ROUTES in @phoenix/shared. Every route is Zod-validated, rate-limited and
 * RBAC-guarded server-side.
 */
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import {
  APP_HEALTH,
  APPROVAL_STATUSES,
  CATEGORIES,
  ENVIRONMENTS,
  RECOVERY_OUTCOMES,
  ROLES,
  SECRET_NAMES,
  applicationInputSchema,
  applicationUpdateSchema,
  approveSchema,
  assignIncidentSchema,
  closeIncidentSchema,
  createIncidentSchema,
  feedbackSchema,
  incidentListQuerySchema,
  loginSchema,
  memoryListQuerySchema,
  memorySearchSchema,
  objectIdSchema,
  paginationQuerySchema,
  putSecretSchema,
  registerSchema,
  rejectSchema,
  rotateKeySchema,
  updateIncidentSchema,
  updateRoleSchema,
  updateSystemConfigSchema,
} from '@phoenix/shared';
import type { Env } from '../config/env';
import { createAuthController } from '../controllers/authController';
import {
  createAnalyticsController,
  createApplicationController,
  createApprovalController,
  createConfigController,
  createIncidentController,
  createMemoryController,
  createNotificationController,
  createSecurityController,
  createUserController,
} from '../controllers/coreControllers';
import { authenticate, requirePermission } from '../middleware/auth';
import { createRateLimiters, type RateLimitOptions } from '../middleware/rateLimit';
import { idParam, validate } from '../middleware/validate';
import type { CoreServices } from '../services';
import { listAudit, verifyAuditChain } from '../services/auditService';
import { verifyAccessToken } from '../services/tokenService';

export interface ApiRouterDeps {
  env: Env;
  services: CoreServices;
  rateLimit?: RateLimitOptions;
}

const page = paginationQuerySchema;
const boolQuery = z
  .enum(['true', 'false', '1', '0'])
  .optional()
  .transform((v) => v === 'true' || v === '1');

/** Sets req.user when a valid bearer token is present; never fails. */
function optionalAuth(secret: string): RequestHandler {
  return (req, _res, next) => {
    const m = /^Bearer\s+(\S+)$/.exec(req.headers.authorization ?? '');
    if (m?.[1]) req.user = verifyAccessToken(m[1], { secret }) ?? undefined;
    next();
  };
}

export function createApiRouter(deps: ApiRouterDeps): Router {
  const { env, services } = deps;
  const production = env.NODE_ENV === 'production';
  const limits = createRateLimiters(deps.rateLimit);
  const auth = authenticate(env.JWT_SECRET);
  const can = requirePermission;
  const router = Router();
  router.use(limits.general);

  // ── Auth ────────────────────────────────────────────────────────────────
  const a = createAuthController(services.auth, production);
  router.post('/auth/register', limits.auth, validate({ body: registerSchema }), a.register);
  router.post('/auth/login', limits.auth, validate({ body: loginSchema }), a.login);
  router.post('/auth/refresh', limits.auth, a.refresh);
  router.post('/auth/logout', limits.auth, optionalAuth(env.JWT_SECRET), a.logout);
  router.get('/auth/me', auth, a.me);

  // ── Public ──────────────────────────────────────────────────────────────
  const an = createAnalyticsController(services);
  router.get('/analytics/public', an.publicStats);

  // ── Users (Admin) ───────────────────────────────────────────────────────
  const u = createUserController(services);
  router.get('/users', auth, can('users:manage'), validate({ query: page.extend({ role: z.enum(ROLES).optional() }) }), u.list);
  router.patch('/users/:id/role', auth, can('users:manage'), validate({ params: idParam, body: updateRoleSchema }), u.updateRole);

  // ── Applications ────────────────────────────────────────────────────────
  const ap = createApplicationController(services);
  router.get(
    '/applications',
    auth,
    can('incidents:read'),
    validate({ query: page.extend({ environment: z.enum(ENVIRONMENTS).optional(), status: z.enum(APP_HEALTH).optional() }) }),
    ap.list,
  );
  router.post('/applications', auth, can('apps:manage'), validate({ body: applicationInputSchema }), ap.create);
  router.get('/applications/:id', auth, can('incidents:read'), validate({ params: idParam }), ap.get);
  router.put('/applications/:id', auth, can('apps:manage'), validate({ params: idParam, body: applicationUpdateSchema }), ap.update);
  router.delete('/applications/:id', auth, can('apps:manage'), validate({ params: idParam }), ap.remove);
  router.post('/applications/:id/ingest-token', auth, can('apps:manage'), validate({ params: idParam }), ap.rotateIngestToken);

  // ── Incidents ───────────────────────────────────────────────────────────
  const inc = createIncidentController(services);
  router.get('/incidents', auth, can('incidents:read'), validate({ query: page.extend(incidentListQuerySchema.shape) }), inc.list);
  router.post('/incidents', auth, can('incidents:write'), validate({ body: createIncidentSchema }), inc.create);
  router.get('/incidents/export', auth, can('incidents:read'), validate({ query: incidentListQuerySchema }), inc.exportCsv);
  router.get('/incidents/:id', auth, can('incidents:read'), validate({ params: idParam }), inc.get);
  router.patch('/incidents/:id', auth, can('incidents:write'), validate({ params: idParam, body: updateIncidentSchema }), inc.update);
  router.post('/incidents/:id/assign', auth, can('incidents:write'), validate({ params: idParam, body: assignIncidentSchema }), inc.assign);
  router.post('/incidents/:id/close', auth, can('incidents:write'), validate({ params: idParam, body: closeIncidentSchema }), inc.close);
  router.post('/incidents/:id/feedback', auth, can('feedback:write'), validate({ params: idParam, body: feedbackSchema }), inc.feedback);
  router.get('/incidents/:id/report', auth, can('incidents:read'), validate({ params: idParam }), inc.report);

  // ── Approvals ───────────────────────────────────────────────────────────
  const apr = createApprovalController(services);
  router.get(
    '/approvals',
    auth,
    can('incidents:read'),
    validate({ query: page.extend({ status: z.enum(APPROVAL_STATUSES).optional(), incidentId: objectIdSchema.optional() }) }),
    apr.list,
  );
  router.post('/approvals/:id/approve', auth, can('approvals:decide'), validate({ params: idParam, body: approveSchema }), apr.approve);
  router.post('/approvals/:id/reject', auth, can('approvals:decide'), validate({ params: idParam, body: rejectSchema }), apr.reject);

  // ── Memory (specific paths before /memory/:id) ──────────────────────────
  const m = createMemoryController(services);
  router.get(
    '/memory',
    auth,
    can('memory:read'),
    validate({ query: page.extend(memoryListQuerySchema.shape) }),
    m.list,
  );
  router.post('/memory/search', auth, can('memory:read'), limits.ai, validate({ body: memorySearchSchema }), m.search);
  router.get('/memory/statistics', auth, can('memory:read'), m.statistics);
  router.get(
    '/memory/runbook/:applicationId',
    auth,
    can('memory:read'),
    validate({ params: z.object({ applicationId: objectIdSchema }), query: z.object({ refresh: boolQuery }) }),
    m.runbook,
  );
  router.get('/memory/learning-curve/:incidentId', auth, can('memory:read'), validate({ params: z.object({ incidentId: objectIdSchema }) }), m.learningCurve);
  router.get('/memory/similar/:incidentId', auth, can('memory:read'), validate({ params: z.object({ incidentId: objectIdSchema }) }), m.similar);
  router.get('/memory/:id', auth, can('memory:read'), validate({ params: idParam }), m.get);

  // ── Analytics ───────────────────────────────────────────────────────────
  router.get('/analytics/overview', auth, can('incidents:read'), an.overview);
  router.get(
    '/analytics/incidents',
    auth,
    can('incidents:read'),
    validate({ query: z.object({ days: z.coerce.number().int().min(1).max(90).default(30) }) }),
    an.incidents,
  );
  router.get('/analytics/recovery', auth, can('incidents:read'), an.recovery);

  // ── Audit ───────────────────────────────────────────────────────────────
  router.get(
    '/audit',
    auth,
    can('audit:read'),
    validate({ query: page.extend({ action: z.string().max(120).optional(), actor: z.string().max(200).optional() }) }),
    async (req, res) => {
      res.json(await listAudit(req.query as unknown as Parameters<typeof listAudit>[0]));
    },
  );
  router.get('/audit/verify', auth, can('audit:read'), async (_req, res) => {
    res.json(await verifyAuditChain());
  });

  // ── Security (Admin) ────────────────────────────────────────────────────
  const sec = createSecurityController(services);
  router.get('/security/status', auth, can('secrets:manage'), sec.status);
  router.put(
    '/security/secrets/:name',
    auth,
    can('secrets:manage'),
    validate({ params: z.object({ name: z.enum(SECRET_NAMES) }), body: putSecretSchema }),
    sec.putSecret,
  );
  router.post('/security/rotate', auth, can('secrets:manage'), validate({ body: rotateKeySchema }), sec.rotate);

  // ── Notifications ───────────────────────────────────────────────────────
  const n = createNotificationController(services);
  router.get('/notifications', auth, can('incidents:read'), validate({ query: page.extend({ unread: boolQuery }) }), n.list);
  router.post('/notifications/read-all', auth, can('incidents:read'), n.readAll);
  router.post('/notifications/:id/read', auth, can('incidents:read'), validate({ params: idParam }), n.read);

  // ── System configuration ────────────────────────────────────────────────
  const c = createConfigController(services);
  router.get('/config', auth, can('incidents:read'), c.get);
  router.put('/config', auth, can('config:manage'), validate({ body: updateSystemConfigSchema }), c.update);
  router.patch('/config', auth, can('config:manage'), validate({ body: updateSystemConfigSchema }), c.update);

  return router;
}

export { CATEGORIES, RECOVERY_OUTCOMES };

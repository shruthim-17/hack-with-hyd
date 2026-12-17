/**
 * Thin controllers: request already validated → call service → respond (+ audit for writes).
 */
import type { Request, Response } from 'express';
import type {
  ApplicationInput,
  ApplicationUpdate,
  ApprovalStatus,
  Category,
  CreateIncidentInput,
  FeedbackInput,
  IncidentListQuery,
  MemorySearchInput,
  RecoveryOutcome,
  Role,
  SecretName,
} from '@phoenix/shared';
import { audit } from '../middleware/audit';
import { AppError, notFound, unauthenticated, unavailable } from '../middleware/errors';
import type { AuthUser } from '../middleware/types';
import type { CoreServices } from '../services';

const user = (req: Request): AuthUser => {
  if (!req.user) throw unauthenticated();
  return req.user;
};
const actorLabel = (u: AuthUser) => `${u.name} <${u.id}>`;
const param = (req: Request, name: string): string => String((req.params as Record<string, string>)[name]);
const query = <T>(req: Request): T => req.query as unknown as T;

interface Page {
  page: number;
  limit: number;
}

export function createUserController(s: CoreServices) {
  return {
    list: async (req: Request, res: Response) => res.json(await s.users.list(query<Page & { role?: Role }>(req))),
    updateRole: async (req: Request, res: Response) => {
      const u = user(req);
      const { role } = req.body as { role: Role };
      const result = await s.users.updateRole(param(req, 'id'), role, u.id);
      await audit(req, 'user.role_changed', `user:${result.user.id}`, { from: result.previousRole, to: role });
      res.json(result.user);
    },
  };
}

export function createApplicationController(s: CoreServices) {
  return {
    list: async (req: Request, res: Response) => res.json(await s.applications.list(query<Page>(req))),
    get: async (req: Request, res: Response) => res.json(await s.applications.get(param(req, 'id'))),
    create: async (req: Request, res: Response) => {
      const u = user(req);
      const { application, ingestToken } = await s.applications.create(req.body as ApplicationInput, u.id);
      await audit(req, 'application.created', `application:${application.id}`, {
        name: application.name,
        environment: application.environment,
        authHeaderConfigured: application.authHeaderConfigured,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.status(201).json({ application, ingestToken });
    },
    update: async (req: Request, res: Response) => {
      const body = req.body as ApplicationUpdate;
      const app = await s.applications.update(param(req, 'id'), body);
      await audit(req, 'application.updated', `application:${app.id}`, {
        fields: Object.keys(body).filter((k) => k !== 'authHeader'),
        authHeaderChanged: Boolean(body.authHeader),
      });
      res.json(app);
    },
    remove: async (req: Request, res: Response) => {
      const app = await s.applications.remove(param(req, 'id'));
      await audit(req, 'application.deleted', `application:${app.id}`, { name: app.name });
      res.status(204).end();
    },
    rotateIngestToken: async (req: Request, res: Response) => {
      const id = param(req, 'id');
      const result = await s.applications.rotateIngestToken(id);
      await audit(req, 'application.ingest_token_rotated', `application:${id}`);
      res.setHeader('Cache-Control', 'no-store');
      res.json(result);
    },
  };
}

export function createIncidentController(s: CoreServices) {
  return {
    list: async (req: Request, res: Response) => res.json(await s.incidents.list(query<IncidentListQuery & Page>(req))),
    get: async (req: Request, res: Response) => res.json(await s.incidents.get(param(req, 'id'))),
    create: async (req: Request, res: Response) => {
      const incident = await s.incidents.create(req.body as CreateIncidentInput, user(req));
      await audit(req, 'incident.created', `incident:${incident.id}`, { number: incident.number, severity: incident.severity });
      res.status(201).json(incident);
    },
    update: async (req: Request, res: Response) => {
      const incident = await s.incidents.update(param(req, 'id'), req.body as Record<string, never>, user(req));
      await audit(req, 'incident.updated', `incident:${incident.id}`, { fields: Object.keys(req.body as object) });
      res.json(incident);
    },
    assign: async (req: Request, res: Response) => {
      const { assigneeId } = req.body as { assigneeId: string | null };
      const incident = await s.incidents.assign(param(req, 'id'), assigneeId, user(req));
      await audit(req, 'incident.assigned', `incident:${incident.id}`, { assigneeId });
      res.json(incident);
    },
    close: async (req: Request, res: Response) => {
      const { resolutionNotes } = req.body as { resolutionNotes: string };
      const incident = await s.incidents.close(param(req, 'id'), resolutionNotes, user(req));
      await audit(req, 'incident.closed', `incident:${incident.id}`, { number: incident.number });
      res.json(incident);
    },
    feedback: async (req: Request, res: Response) => {
      const body = req.body as FeedbackInput;
      const incident = await s.incidents.feedback(param(req, 'id'), body, user(req));
      await audit(req, 'incident.feedback', `incident:${incident.id}`, {
        confirmed: body.confirmed,
        corrected: Boolean(body.correctedRootCause),
        recommendationHelpful: body.recommendationHelpful ?? null,
      });
      res.status(201).json(incident);
    },
    report: async (req: Request, res: Response) => res.json(await s.incidents.report(param(req, 'id'))),
    exportCsv: async (req: Request, res: Response) => {
      const csv = await s.incidents.exportCsv(query<IncidentListQuery>(req));
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="phoenix-incidents-${new Date().toISOString().slice(0, 10)}.csv"`);
      res.send(csv);
    },
  };
}

export function createApprovalController(s: CoreServices) {
  return {
    list: async (req: Request, res: Response) =>
      res.json(await s.approvals.list(query<Page & { status?: ApprovalStatus; incidentId?: string }>(req))),
    approve: async (req: Request, res: Response) => {
      const { note } = req.body as { note?: string };
      res.json(await s.approvals.approve(param(req, 'id'), user(req), note, req.requestId));
    },
    reject: async (req: Request, res: Response) => {
      const { reason } = req.body as { reason: string };
      res.json(await s.approvals.reject(param(req, 'id'), user(req), reason, req.requestId));
    },
  };
}

export function createMemoryController(s: CoreServices) {
  const port = () => {
    if (!s.memory) throw unavailable('Memory engine');
    return s.memory;
  };
  return {
    list: async (req: Request, res: Response) =>
      res.json(await port().list(query<Page & { category?: Category; outcome?: RecoveryOutcome; applicationId?: string }>(req))),
    search: async (req: Request, res: Response) => res.json(await port().search(req.body as MemorySearchInput & { topK: number })),
    statistics: async (_req: Request, res: Response) => res.json(await port().statistics()),
    runbook: async (req: Request, res: Response) =>
      res.json(await port().runbook(param(req, 'applicationId'), { refresh: query<{ refresh?: boolean }>(req).refresh === true })),
    learningCurve: async (req: Request, res: Response) => res.json(await port().learningCurve(param(req, 'incidentId'))),
    similar: async (req: Request, res: Response) => res.json(await port().similar(param(req, 'incidentId'))),
    get: async (req: Request, res: Response) => {
      const rec = await port().get(param(req, 'id'));
      if (!rec) throw notFound('Memory');
      res.json(rec);
    },
  };
}

export function createAnalyticsController(s: CoreServices) {
  return {
    overview: async (_req: Request, res: Response) => res.json(await s.analytics.overview()),
    incidents: async (req: Request, res: Response) => res.json(await s.analytics.incidents(query<{ days: number }>(req).days)),
    recovery: async (_req: Request, res: Response) => res.json(await s.analytics.recovery()),
    publicStats: async (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'public, max-age=30');
      res.json(await s.analytics.publicStats());
    },
  };
}

export function createSecurityController(s: CoreServices) {
  return {
    status: async (_req: Request, res: Response) => res.json(await s.security.status()),
    putSecret: async (req: Request, res: Response) => {
      const u = user(req);
      const name = param(req, 'name') as SecretName;
      const { value } = req.body as { value: string };
      const status = await s.security.putSecret(name, value, actorLabel(u));
      await audit(req, 'security.secret_updated', `secret:${name}`, { kid: status.kid, masked: status.masked });
      res.json(status);
    },
    rotate: async (req: Request, res: Response) => {
      const { newKid } = req.body as { newKid: string };
      const report = await s.security.rotate(newKid);
      await audit(req, 'security.key_rotated', `kek:${report.activeKid}`, { ...report });
      res.json(report);
    },
  };
}

export function createNotificationController(s: CoreServices) {
  return {
    list: async (req: Request, res: Response) => res.json(await s.notifications.list(user(req), query<Page & { unread?: boolean }>(req))),
    read: async (req: Request, res: Response) => res.json(await s.notifications.markRead(user(req), param(req, 'id'))),
    readAll: async (req: Request, res: Response) => res.json(await s.notifications.markAllRead(user(req))),
  };
}

export function createConfigController(s: CoreServices) {
  return {
    get: async (_req: Request, res: Response) => res.json(await s.config.get()),
    update: async (req: Request, res: Response) => {
      const u = user(req);
      try {
        const { config, changed } = await s.config.update(req.body as Parameters<CoreServices['config']['update']>[0], actorLabel(u));
        await audit(req, 'config.updated', 'config:global', { changed, update: req.body as Record<string, unknown> });
        res.json(config);
      } catch (e) {
        if ((e as { validation?: boolean }).validation) throw new AppError('VALIDATION_ERROR', (e as Error).message);
        throw e;
      }
    },
  };
}

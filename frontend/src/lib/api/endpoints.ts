import {
  API_ROUTES,
  type ActionDefinition,
  type AIStatus,
  type Application,
  type ApplicationInput,
  type AppLog,
  type Approval,
  type DemoState,
  type AuditEntry,
  type AuditVerifyResult,
  type AuthResponse,
  type FeedbackInput,
  type HealthResponse,
  type HealthSummary,
  type Incident,
  type IncidentAnalytics,
  type IncidentDetail,
  type IncidentListQuery,
  type InvestigationReport,
  type LearnedRunbook,
  type LearningCurve,
  type LoginInput,
  type MemoryComparison,
  type MemoryMatch,
  type MemoryMode,
  type MemoryRecall,
  type MemoryRecord,
  type MemorySearchInput,
  type MemoryStatistics,
  type Metric,
  type Notification as PhoenixNotification,
  type OverviewAnalytics,
  type Paginated,
  type PolicyDecision,
  type PublicStats,
  type RecoveryAction,
  type RecoveryAnalytics,
  type RegisterInput,
  type Role,
  type Scenario,
  type SecretName,
  type SecurityStatus,
  type SystemConfig,
  type TriggerSimulationInput,
  type User,
} from '@phoenix/shared';
import { ApiRequestError, http } from './client';

/**
 * List endpoints may answer with a bare array or a `Paginated<T>` envelope; accept both so the UI
 * keeps working whichever the backend settles on.
 */
export function toItems<T>(data: T[] | Paginated<T> | null | undefined): T[] {
  if (!data) return [];
  return Array.isArray(data) ? data : (data.items ?? []);
}

type ListResponse<T> = T[] | Paginated<T>;

/** GET /ai/status also reports the orchestrator's current Memory ON/OFF mode (lead route). */
export type AIStatusWithMode = AIStatus & { memoryMode?: MemoryMode };

/** GET /monitoring/applications/:id */
export interface ApplicationDetail {
  application: Application;
  metrics: Metric[];
  logs: AppLog[];
}

export interface ProposeResult {
  kind: string;
  decision: PolicyDecision | null;
}

/** Resolve a 404 to `null` (resource not created yet, e.g. no investigation so far). */
async function orNull<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch (e) {
    if (e instanceof ApiRequestError && e.status === 404) return null;
    throw e;
  }
}

export interface IncidentListParams extends Partial<IncidentListQuery> {
  page?: number;
  limit?: number;
}

export interface TimeRangeParams {
  applicationId?: string;
  from?: string;
  to?: string;
  limit?: number;
}

const get = async <T>(url: string, params?: object): Promise<T> =>
  (await http.get<T>(url, { params })).data;
const post = async <T>(url: string, body?: unknown): Promise<T> =>
  (await http.post<T>(url, body)).data;
const put = async <T>(url: string, body?: unknown): Promise<T> =>
  (await http.put<T>(url, body)).data;
const patch = async <T>(url: string, body?: unknown): Promise<T> =>
  (await http.patch<T>(url, body)).data;
const del = async <T>(url: string): Promise<T> => (await http.delete<T>(url)).data;

export const api = {
  system: { health: () => get<HealthResponse>(API_ROUTES.system.health) },
  auth: {
    login: (body: LoginInput) => post<AuthResponse>(API_ROUTES.auth.login, body),
    register: (body: RegisterInput) => post<AuthResponse>(API_ROUTES.auth.register, body),
    logout: () => post<void>(API_ROUTES.auth.logout),
    me: () => get<User>(API_ROUTES.auth.me),
  },
  users: {
    list: async () => toItems(await get<ListResponse<User>>(API_ROUTES.users.list)),
    setRole: (id: string, role: Role) => patch<User>(API_ROUTES.users.role(id), { role }),
  },
  applications: {
    list: async () => toItems(await get<ListResponse<Application>>(API_ROUTES.applications.list)),
    create: (body: ApplicationInput) =>
      post<Application & { ingestToken?: string }>(API_ROUTES.applications.list, body),
    update: (id: string, body: Partial<ApplicationInput>) =>
      put<Application>(API_ROUTES.applications.one(id), body),
    remove: (id: string) => del<void>(API_ROUTES.applications.one(id)),
  },
  monitoring: {
    metrics: async (params: TimeRangeParams) =>
      toItems(await get<ListResponse<Metric>>(API_ROUTES.monitoring.metrics, params)),
    health: () => get<HealthSummary>(API_ROUTES.monitoring.health),
    logs: async (params: TimeRangeParams) =>
      toItems(await get<ListResponse<AppLog>>(API_ROUTES.monitoring.logs, params)),
    application: (id: string) => get<ApplicationDetail>(`/monitoring/applications/${id}`),
  },
  incidents: {
    list: (params: IncidentListParams) =>
      get<Paginated<Incident>>(API_ROUTES.incidents.list, params),
    one: (id: string) => get<IncidentDetail>(API_ROUTES.incidents.one(id)),
    assign: (id: string, assigneeId: string | null) =>
      post<Incident>(API_ROUTES.incidents.assign(id), { assigneeId }),
    close: (id: string, resolutionNotes: string) =>
      post<Incident>(API_ROUTES.incidents.close(id), { resolutionNotes }),
    feedback: (id: string, body: FeedbackInput) =>
      post<unknown>(API_ROUTES.incidents.feedback(id), body),
  },
  ai: {
    investigate: (incidentId: string, memoryMode: MemoryMode) =>
      post<InvestigationReport>(API_ROUTES.ai.investigate(incidentId), { memoryMode }),
    investigation: (incidentId: string) =>
      orNull(get<InvestigationReport>(API_ROUTES.ai.investigation(incidentId))),
    compare: (incidentId: string) => get<MemoryComparison>(API_ROUTES.ai.compare(incidentId)),
    status: () => get<AIStatusWithMode>(API_ROUTES.ai.status),
    setMemoryMode: (memoryMode: MemoryMode) =>
      put<{ memoryMode: MemoryMode }>('/ai/memory-mode', { memoryMode }),
  },
  memory: {
    list: async (params?: { category?: string; outcome?: string; applicationId?: string }) =>
      toItems(await get<ListResponse<MemoryRecord>>(API_ROUTES.memory.list, params)),
    search: (body: MemorySearchInput) => post<MemoryRecall>(API_ROUTES.memory.search, body),
    statistics: () => get<MemoryStatistics>(API_ROUTES.memory.statistics),
    runbook: (applicationId: string, refresh = false) =>
      orNull(
        get<LearnedRunbook | null>(
          API_ROUTES.memory.runbook(applicationId),
          refresh ? { refresh: 'true' } : undefined,
        ),
      ),
    learningCurve: (incidentId: string) =>
      get<LearningCurve>(API_ROUTES.memory.learningCurve(incidentId)),
    similar: async (incidentId: string): Promise<MemoryMatch[]> => {
      const data = await get<MemoryRecall | MemoryMatch[]>(API_ROUTES.memory.similar(incidentId));
      return Array.isArray(data) ? data : (data?.matches ?? []);
    },
  },
  healing: {
    actions: async () =>
      toItems(await get<ListResponse<ActionDefinition>>(API_ROUTES.healing.actions)),
    history: async (params?: { incidentId?: string }) =>
      toItems(await get<ListResponse<RecoveryAction>>(API_ROUTES.healing.history, params)),
    propose: (incidentId: string, actionId: ActionDefinition['id'], reason?: string) =>
      post<ProposeResult>(API_ROUTES.healing.propose(incidentId), { actionId, reason }),
  },
  approvals: {
    list: async (params?: { status?: string; incidentId?: string }) =>
      toItems(await get<ListResponse<Approval>>(API_ROUTES.approvals.list, params)),
    approve: (id: string, note?: string) =>
      post<Approval>(API_ROUTES.approvals.approve(id), note ? { note } : {}),
    reject: (id: string, reason: string) =>
      post<Approval>(API_ROUTES.approvals.reject(id), { reason }),
  },
  analytics: {
    overview: () => get<OverviewAnalytics>(API_ROUTES.analytics.overview),
    incidents: () => get<IncidentAnalytics>(API_ROUTES.analytics.incidents),
    recovery: () => get<RecoveryAnalytics>(API_ROUTES.analytics.recovery),
    publicStats: () => get<PublicStats>(API_ROUTES.analytics.publicStats),
  },
  simulation: {
    scenarios: async () =>
      toItems(await get<ListResponse<Scenario>>(API_ROUTES.simulation.scenarios)),
    trigger: (body: TriggerSimulationInput) => post<unknown>(API_ROUTES.simulation.trigger, body),
    reset: () => post<unknown>(API_ROUTES.simulation.reset),
    state: () => get<DemoState>('/simulation/state'),
  },
  audit: {
    list: async () => toItems(await get<ListResponse<AuditEntry>>(API_ROUTES.audit.list)),
    verify: () => get<AuditVerifyResult>(API_ROUTES.audit.verify),
  },
  security: {
    status: () => get<SecurityStatus>(API_ROUTES.security.status),
    putSecret: (name: SecretName, value: string) =>
      put<unknown>(API_ROUTES.security.secret(name), { value }),
    rotate: (newKid: string) => post<unknown>(API_ROUTES.security.rotate, { newKid }),
  },
  notifications: {
    list: async () =>
      toItems(await get<ListResponse<PhoenixNotification>>(API_ROUTES.notifications.list)),
    read: (id: string) => post<unknown>(API_ROUTES.notifications.read(id)),
    readAll: () => post<unknown>(API_ROUTES.notifications.readAll),
  },
  config: {
    get: () => get<SystemConfig>(API_ROUTES.config.get),
    update: (body: Partial<{ [K in keyof SystemConfig]: Partial<SystemConfig[K]> }>) =>
      put<SystemConfig>(API_ROUTES.config.update, body),
  },
};

/** Authenticated file download (report PDF/JSON, CSV export): bearer header can't ride a plain <a>. */
export async function downloadFile(url: string, fallbackName: string): Promise<void> {
  const res = await http.get<Blob>(url, { responseType: 'blob' });
  const disposition = String(res.headers['content-disposition'] ?? '');
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  const name = match?.[1] ?? fallbackName;
  const href = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = href;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(href);
}

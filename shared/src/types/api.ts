/**
 * REST route catalogue (spec §19). Paths are relative to `/api`.
 * Frontend and Postman collection use these; backend routers must match.
 */
export const API_ROUTES = {
  auth: {
    register: '/auth/register',
    login: '/auth/login',
    refresh: '/auth/refresh',
    logout: '/auth/logout',
    me: '/auth/me',
  },
  users: { list: '/users', role: (id: string) => `/users/${id}/role` },
  applications: { list: '/applications', one: (id: string) => `/applications/${id}` },
  monitoring: {
    metrics: '/monitoring/metrics',
    health: '/monitoring/health',
    application: (id: string) => `/monitoring/applications/${id}`,
    events: '/monitoring/events',
    logs: '/monitoring/logs',
  },
  incidents: {
    list: '/incidents',
    one: (id: string) => `/incidents/${id}`,
    assign: (id: string) => `/incidents/${id}/assign`,
    close: (id: string) => `/incidents/${id}/close`,
    feedback: (id: string) => `/incidents/${id}/feedback`,
    report: (id: string) => `/incidents/${id}/report`,
    export: '/incidents/export',
  },
  ai: {
    investigate: (incidentId: string) => `/ai/investigate/${incidentId}`,
    investigation: (incidentId: string) => `/ai/investigation/${incidentId}`,
    compare: (incidentId: string) => `/ai/compare/${incidentId}`,
    status: '/ai/status',
    memoryMode: '/ai/memory-mode',
  },
  memory: {
    list: '/memory',
    search: '/memory/search',
    statistics: '/memory/statistics',
    one: (id: string) => `/memory/${id}`,
    similar: (incidentId: string) => `/memory/similar/${incidentId}`,
    runbook: (applicationId: string) => `/memory/runbook/${applicationId}`,
    learningCurve: (incidentId: string) => `/memory/learning-curve/${incidentId}`,
  },
  healing: {
    actions: '/healing/actions',
    propose: (incidentId: string) => `/healing/propose/${incidentId}`,
    execute: (actionId: string) => `/healing/execute/${actionId}`,
    history: '/healing/history',
  },
  approvals: {
    list: '/approvals',
    approve: (id: string) => `/approvals/${id}/approve`,
    reject: (id: string) => `/approvals/${id}/reject`,
  },
  analytics: {
    overview: '/analytics/overview',
    incidents: '/analytics/incidents',
    recovery: '/analytics/recovery',
    publicStats: '/analytics/public',
  },
  simulation: {
    scenarios: '/simulation/scenarios',
    trigger: '/simulation/trigger',
    reset: '/simulation/reset',
    state: '/simulation/state',
  },
  audit: { list: '/audit', verify: '/audit/verify' },
  security: {
    status: '/security/status',
    secret: (name: string) => `/security/secrets/${name}`,
    rotate: '/security/rotate',
  },
  notifications: {
    list: '/notifications',
    read: (id: string) => `/notifications/${id}/read`,
    readAll: '/notifications/read-all',
  },
  config: { get: '/config', update: '/config' },
  system: { health: '/health' },
} as const;

export interface HealthResponse {
  status: 'ok' | 'degraded';
  version: string;
  uptimeSeconds: number;
  db: 'up' | 'down';
  aiMode: 'LIVE' | 'FALLBACK';
  aiProvider: 'groq' | 'gemini' | 'openai' | 'fallback';
  memoryBackend: 'hindsight' | 'local-fallback';
  time: string;
}

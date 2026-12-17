import { vi } from 'vitest';
import type { Paginated } from '@phoenix/shared';
import { app, approval, comparison, incident, report } from './fixtures';

function page<T>(items: T[]): Paginated<T> {
  return { items, page: 1, limit: 20, total: items.length, totalPages: 1 };
}

/** Builds a fully-stubbed `api` object for page tests. Override per test with mockResolvedValue. */
export function createMockApi() {
  return {
    system: { health: vi.fn() },
    auth: { login: vi.fn(), register: vi.fn(), logout: vi.fn(), me: vi.fn() },
    users: { list: vi.fn().mockResolvedValue([]), setRole: vi.fn() },
    applications: {
      list: vi.fn().mockResolvedValue([app]),
      create: vi.fn(),
      update: vi.fn(),
      remove: vi.fn(),
    },
    monitoring: {
      metrics: vi.fn().mockResolvedValue([]),
      health: vi.fn(),
      logs: vi.fn().mockResolvedValue([]),
      application: vi.fn(),
    },
    incidents: {
      list: vi.fn().mockResolvedValue(page([incident])),
      one: vi.fn().mockResolvedValue(incident),
      assign: vi.fn(),
      close: vi.fn(),
      feedback: vi.fn().mockResolvedValue({}),
    },
    ai: {
      investigate: vi.fn().mockResolvedValue(report),
      investigation: vi.fn().mockResolvedValue(report),
      compare: vi.fn().mockResolvedValue(comparison),
      status: vi.fn().mockResolvedValue({
        provider: 'fallback',
        mode: 'FALLBACK',
        model: null,
        circuit: 'CLOSED',
        embeddingProvider: 'hash',
        vectorSearch: false,
        memoryBackend: 'local-fallback',
        hindsightReachable: false,
        memoryMode: 'ON',
      }),
      setMemoryMode: vi.fn().mockImplementation(async (memoryMode: string) => ({ memoryMode })),
    },
    memory: {
      list: vi.fn().mockResolvedValue([]),
      search: vi.fn(),
      statistics: vi.fn(),
      runbook: vi.fn().mockResolvedValue(null),
      learningCurve: vi.fn().mockResolvedValue({
        fingerprint: 'f'.repeat(64),
        applicationName: 'checkout-api',
        category: 'DATABASE',
        points: [],
      }),
      similar: vi.fn().mockResolvedValue([]),
    },
    healing: {
      actions: vi.fn().mockResolvedValue([]),
      history: vi.fn().mockResolvedValue([]),
      propose: vi.fn(),
    },
    approvals: {
      list: vi.fn().mockResolvedValue([approval]),
      approve: vi.fn().mockResolvedValue({ ...approval, status: 'APPROVED' }),
      reject: vi.fn(),
    },
    analytics: {
      overview: vi.fn(),
      incidents: vi.fn(),
      recovery: vi.fn(),
      publicStats: vi.fn().mockResolvedValue({ systemsWatched: 1, incidentsResolved: 2 }),
    },
    simulation: {
      scenarios: vi.fn().mockResolvedValue([]),
      trigger: vi.fn().mockResolvedValue({ ok: true }),
      reset: vi.fn().mockResolvedValue({ ok: true }),
      state: vi.fn().mockResolvedValue({
        version: 'v2.3.0',
        previousVersion: null,
        activeFaults: [],
        stubborn: false,
        configVersion: 'cfg-1',
        workerHealthy: true,
        startedAt: '2026-12-17T10:00:00.000Z',
      }),
    },
    audit: { list: vi.fn().mockResolvedValue([]), verify: vi.fn() },
    security: { status: vi.fn(), putSecret: vi.fn(), rotate: vi.fn() },
    notifications: { list: vi.fn().mockResolvedValue([]), read: vi.fn(), readAll: vi.fn() },
    config: { get: vi.fn(), update: vi.fn() },
  };
}
export type MockApi = ReturnType<typeof createMockApi>;

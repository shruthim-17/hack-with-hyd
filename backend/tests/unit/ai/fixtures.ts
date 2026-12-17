import type { ActionId, MemoryMatch, MemoryRecall } from '@phoenix/shared';
import type { InvestigationContext } from '../../../src/integrations/ai/types';

export const APP_ID = '66f1a2b3c4d5e6f7a8b9c0d1';
export const INCIDENT_ID = '66f1a2b3c4d5e6f7a8b9c0e2';
export const hex = (n: number) => n.toString(16).padStart(24, '0');
export const FAKE_KEY = 'sk-proj-test-key-not-real-1234567890';

export const ALL_ACTIONS: ActionId[] = [
  'RESTART_SERVICE',
  'RETRY_API',
  'ROLLBACK_DEPLOYMENT',
  'RESTORE_CONFIGURATION',
  'WORKER_RECOVERY',
  'SCALE_OR_DROP_CACHE',
];

/** Realistic "DB failure after deploy" incident on checkout-api. */
export function dbAfterDeployContext(
  overrides: Partial<InvestigationContext> = {},
): InvestigationContext {
  const base = Date.parse('2026-12-17T09:42:00.000Z');
  const t = (offsetSec: number) => new Date(base + offsetSec * 1000).toISOString();
  return {
    incident: {
      id: INCIDENT_ID,
      number: 'INC-0042',
      applicationId: APP_ID,
      applicationName: 'shopnest-checkout-api',
      title: 'Checkout API error rate 64% after deploy',
      description: 'Error rate breached 10% for 3 consecutive windows',
      category: 'DATABASE',
      severity: 'P1',
      fingerprint: 'shopnest-checkout-api:DATABASE:mongo-timeout',
      detectedAt: t(40),
      failureStartedAt: t(14),
    },
    logs: [
      {
        id: hex(101),
        timestamp: t(14),
        level: 'error',
        service: 'checkout-api',
        message:
          'MongoServerSelectionError: Server selection timed out after 5000 ms connecting to orders-db-0.internal:27017',
      },
      {
        id: hex(102),
        timestamp: t(16),
        level: 'error',
        service: 'checkout-api',
        message:
          'POST /api/checkout 500 - database timeout while reserving inventory (orderId=8812)',
      },
      {
        id: hex(103),
        timestamp: t(19),
        level: 'error',
        service: 'checkout-api',
        message: 'connection pool exhausted: 0/10 available, acquire timeout 3000ms',
      },
      {
        id: hex(104),
        timestamp: t(22),
        level: 'warn',
        service: 'checkout-api',
        message: 'retrying query orders.find attempt 3/3',
      },
    ],
    metrics: [
      {
        id: hex(201),
        timestamp: t(0),
        responseTime: 180,
        errorRate: 0.4,
        cpuUsage: 31,
        memoryUsage: 48,
        status: 'healthy',
        statusCode: 200,
      },
      {
        id: hex(202),
        timestamp: t(20),
        responseTime: 5100,
        errorRate: 41,
        cpuUsage: 36,
        memoryUsage: 50,
        status: 'degraded',
        statusCode: 500,
      },
      {
        id: hex(203),
        timestamp: t(35),
        responseTime: 5200,
        errorRate: 64,
        cpuUsage: 35,
        memoryUsage: 51,
        status: 'unhealthy',
        statusCode: 500,
      },
    ],
    deployments: [
      {
        id: hex(301),
        version: 'v2.3.1',
        previousVersion: 'v2.3.0',
        status: 'SUCCEEDED',
        notes: 'checkout: switch orders repository to new connection settings',
        deployedAt: t(0),
      },
    ],
    configChanges: [],
    allowedActions: ALL_ACTIONS,
    approvalRequiredActions: ['ROLLBACK_DEPLOYMENT', 'RESTORE_CONFIGURATION'],
    memory: null,
    ...overrides,
  };
}

export function match(
  p: Partial<MemoryMatch> & Pick<MemoryMatch, 'memoryId' | 'label'>,
): MemoryMatch {
  return {
    backend: 'hindsight',
    text: 'past incident',
    type: 'experience',
    incidentId: null,
    incidentNumber: null,
    actionId: null,
    outcome: null,
    similarity: null,
    rank: 0,
    occurredAt: null,
    recommendable: false,
    ...p,
  };
}

export function recall(matches: MemoryMatch[]): MemoryRecall {
  return {
    backend: 'hindsight',
    bankId: `phoenix-app-${APP_ID}`,
    query: 'q',
    matches,
    latencyMs: 5,
    fallbackReason: null,
  };
}

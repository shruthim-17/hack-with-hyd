/**
 * Seed catalogue: realistic history for a fresh Phoenix install (spec §24).
 * Pure data, no DB access. `seed.ts` (Wave 2) turns it into Mongo documents, audit entries
 * (valid hash chain) and Hindsight RETAINs into each application's bank.
 * Timestamps are relative offsets so the seed always looks recent.
 */
import type { ActionId, Category, RecoveryOutcome, Severity } from '@phoenix/shared';

export const DAY = 86_400_000;
export const MIN = 60_000;

export interface SeedApp {
  key: 'shopnest' | 'payments' | 'inventory';
  name: string;
  environment: 'demo' | 'staging' | 'prod';
  description: string;
  healthEndpoint: string;
  endpoints: string[];
  /** Resolved at seed time from env (DEMO_APP_URL / BACKEND_URL). */
  baseUrlFrom: 'DEMO_APP_URL' | 'BACKEND_URL';
}

export const SEED_APPS: SeedApp[] = [
  {
    key: 'shopnest',
    name: 'checkout-api',
    environment: 'demo',
    description:
      'ShopNest storefront checkout, cart and order service (Node 22, Postgres primary pg-primary.internal).',
    healthEndpoint: '/health',
    endpoints: ['/api/products', '/api/orders', '/api/checkout'],
    baseUrlFrom: 'DEMO_APP_URL',
  },
  {
    key: 'payments',
    name: 'payments-gateway',
    environment: 'staging',
    description: 'Card authorisation and refunds proxy in front of the acquiring bank (staging).',
    healthEndpoint: '/api/health',
    endpoints: [],
    baseUrlFrom: 'BACKEND_URL',
  },
  {
    key: 'inventory',
    name: 'inventory-sync',
    environment: 'staging',
    description: 'Warehouse stock reconciliation worker and REST API (nightly + streaming deltas).',
    healthEndpoint: '/api/health',
    endpoints: [],
    baseUrlFrom: 'BACKEND_URL',
  },
];

export interface SeedIncident {
  app: SeedApp['key'];
  daysAgo: number;
  /** Minutes from failure start to detection (MTTD). */
  mttdMin: number;
  /** Minutes from detection to verified resolution (MTTR); null when escalated/unresolved. */
  mttrMin: number | null;
  title: string;
  category: Category;
  severity: Severity;
  signature: string;
  rootCause: string;
  logs: string[];
  deploy?: { version: string; previousVersion: string; notes: string };
  action: ActionId | null;
  outcome: RecoveryOutcome;
  confidence: number;
  before: { responseTime: number; errorRate: number; cpuUsage: number; memoryUsage: number };
  after: { responseTime: number; errorRate: number; cpuUsage: number; memoryUsage: number } | null;
  approvedBy?: 'admin' | 'devops';
  rejectedReason?: string;
  humanConfirmed?: boolean;
  correctedRootCause?: string;
}

const healthyAfter = { responseTime: 182, errorRate: 0, cpuUsage: 41, memoryUsage: 58 };

export const SEED_INCIDENTS: SeedIncident[] = [
  {
    app: 'shopnest',
    daysAgo: 23,
    mttdMin: 1.4,
    mttrMin: 6.5,
    title: 'Checkout failing with database connection timeouts after deploy v2.1.4',
    category: 'DATABASE',
    severity: 'P0',
    signature: 'ECONNTIMEOUT pg-primary.internal:5432',
    rootCause:
      'Deploy v2.1.4 lowered DB_POOL_SIZE from 20 to 2; checkout requests queued and timed out against pg-primary.',
    logs: [
      '{"level":"error","msg":"connect ECONNTIMEOUT pg-primary.internal:5432 after 5000ms","route":"/api/checkout","pool":{"size":2,"waiting":118}}',
      '{"level":"error","msg":"TimeoutError: ResourceRequest timed out","route":"/api/checkout","durationMs":5003}',
      '{"level":"warn","msg":"db pool exhausted, 118 requests waiting"}',
    ],
    deploy: {
      version: 'v2.1.4',
      previousVersion: 'v2.1.3',
      notes: 'Tune connection pool, bump pg driver to 8.13',
    },
    action: 'ROLLBACK_DEPLOYMENT',
    outcome: 'SUCCESS',
    confidence: 0.88,
    before: { responseTime: 4780, errorRate: 37.5, cpuUsage: 63, memoryUsage: 71 },
    after: healthyAfter,
    approvedBy: 'devops',
    humanConfirmed: true,
  },
  {
    app: 'shopnest',
    daysAgo: 21,
    mttdMin: 0.9,
    mttrMin: 2.1,
    title: 'checkout-api health endpoint returning 503 (process wedged)',
    category: 'AVAILABILITY',
    severity: 'P1',
    signature: 'GET /health 503 event loop blocked',
    rootCause: 'Event loop blocked by a synchronous PDF invoice render; health checks timed out.',
    logs: [
      '{"level":"error","msg":"event loop lag 4210ms exceeds 1000ms threshold"}',
      '{"level":"error","msg":"GET /health 503 Service Unavailable","durationMs":5001}',
    ],
    action: 'RESTART_SERVICE',
    outcome: 'SUCCESS',
    confidence: 0.81,
    before: { responseTime: 5001, errorRate: 100, cpuUsage: 99, memoryUsage: 64 },
    after: healthyAfter,
    humanConfirmed: true,
  },
  {
    app: 'shopnest',
    daysAgo: 19,
    mttdMin: 2.2,
    mttrMin: null,
    title: 'Elevated HTTP 500s on /api/orders after config change',
    category: 'CONFIGURATION',
    severity: 'P1',
    signature: "TypeError: Cannot read properties of undefined (reading 'currency')",
    rootCause:
      'Config snapshot cfg-0412 removed DEFAULT_CURRENCY; order serialiser threw on every request.',
    logs: [
      '{"level":"error","msg":"TypeError: Cannot read properties of undefined (reading \'currency\')","route":"/api/orders","stack":"at serialiseOrder (orders.ts:88)"}',
      '{"level":"info","msg":"config reloaded","version":"cfg-0412"}',
    ],
    action: 'RESTART_SERVICE',
    outcome: 'FAILED',
    confidence: 0.52,
    before: { responseTime: 240, errorRate: 42, cpuUsage: 38, memoryUsage: 55 },
    after: { responseTime: 236, errorRate: 41, cpuUsage: 37, memoryUsage: 55 },
    correctedRootCause:
      'Bad config snapshot cfg-0412 (missing DEFAULT_CURRENCY); restart reloads the same bad config, restore config instead.',
  },
  {
    app: 'shopnest',
    daysAgo: 19,
    mttdMin: 0.5,
    mttrMin: 4.0,
    title: 'Orders API 500s persist: restore last known-good configuration',
    category: 'CONFIGURATION',
    severity: 'P1',
    signature: "TypeError: Cannot read properties of undefined (reading 'currency')",
    rootCause: 'Config snapshot cfg-0412 removed DEFAULT_CURRENCY.',
    logs: ['{"level":"info","msg":"config restored","from":"cfg-0412","to":"cfg-0409"}'],
    action: 'RESTORE_CONFIGURATION',
    outcome: 'SUCCESS',
    confidence: 0.86,
    before: { responseTime: 236, errorRate: 41, cpuUsage: 37, memoryUsage: 55 },
    after: healthyAfter,
    approvedBy: 'admin',
    humanConfirmed: true,
  },
  {
    app: 'shopnest',
    daysAgo: 16,
    mttdMin: 1.1,
    mttrMin: 3.2,
    title: 'Product listing latency above 3s (slow upstream search)',
    category: 'LATENCY',
    severity: 'P2',
    signature: 'GET /api/products p95 3400ms',
    rootCause:
      'Search sidecar retried a flapping replica; transient, cleared by bounded API retry.',
    logs: ['{"level":"warn","msg":"upstream search-replica-2 timeout, retrying","attempt":3}'],
    action: 'RETRY_API',
    outcome: 'SUCCESS',
    confidence: 0.67,
    before: { responseTime: 3420, errorRate: 4, cpuUsage: 46, memoryUsage: 60 },
    after: healthyAfter,
  },
  {
    app: 'shopnest',
    daysAgo: 14,
    mttdMin: 1.8,
    mttrMin: 5.4,
    title: 'Order confirmation worker stopped consuming queue',
    category: 'WORKER',
    severity: 'P2',
    signature: 'worker heartbeat missing order-confirmations',
    rootCause: 'Worker crashed on a malformed SMTP response and did not restart.',
    logs: [
      '{"level":"fatal","msg":"order-confirmations worker exited","code":1,"reason":"SMTP 421 unexpected EOF"}',
    ],
    action: 'WORKER_RECOVERY',
    outcome: 'SUCCESS',
    confidence: 0.79,
    before: { responseTime: 210, errorRate: 2, cpuUsage: 35, memoryUsage: 52 },
    after: healthyAfter,
  },
  {
    app: 'shopnest',
    daysAgo: 11,
    mttdMin: 1.2,
    mttrMin: null,
    title: 'Proposed rollback of v2.2.0 rejected during peak sale',
    category: 'DEPLOYMENT',
    severity: 'P2',
    signature: 'GET /api/checkout 500 rate 6%',
    rootCause: 'New coupon validation in v2.2.0 rejects legacy coupon codes.',
    logs: [
      '{"level":"error","msg":"CouponValidationError: code format SPRING-2026 not allowed","route":"/api/checkout"}',
    ],
    deploy: { version: 'v2.2.0', previousVersion: 'v2.1.5', notes: 'Coupon engine v2' },
    action: 'ROLLBACK_DEPLOYMENT',
    outcome: 'REJECTED',
    confidence: 0.71,
    before: { responseTime: 260, errorRate: 6, cpuUsage: 52, memoryUsage: 61 },
    after: null,
    rejectedReason: 'Peak sale traffic; hotfix v2.2.1 ships in 10 minutes instead of rollback.',
  },
  {
    app: 'shopnest',
    daysAgo: 7,
    mttdMin: 1.0,
    mttrMin: 7.1,
    title: 'Checkout down: DB timeouts immediately after deploy v2.3.0-rc1',
    category: 'DATABASE',
    severity: 'P0',
    signature: 'ECONNTIMEOUT pg-primary.internal:5432',
    rootCause: 'Release candidate pointed DATABASE_HOST at the read replica; writes timed out.',
    logs: [
      '{"level":"error","msg":"connect ECONNTIMEOUT pg-primary.internal:5432 after 5000ms","route":"/api/checkout"}',
      '{"level":"error","msg":"cannot execute INSERT in a read-only transaction"}',
    ],
    deploy: {
      version: 'v2.3.0-rc1',
      previousVersion: 'v2.2.1',
      notes: 'Read/write split for orders',
    },
    action: 'ROLLBACK_DEPLOYMENT',
    outcome: 'SUCCESS',
    confidence: 0.91,
    before: { responseTime: 5012, errorRate: 44, cpuUsage: 58, memoryUsage: 69 },
    after: healthyAfter,
    approvedBy: 'admin',
    humanConfirmed: true,
  },
  {
    app: 'shopnest',
    daysAgo: 4,
    mttdMin: 0.8,
    mttrMin: null,
    title: 'Memory climbing to 94% on checkout-api (image cache)',
    category: 'MEMORY',
    severity: 'P1',
    signature: 'heap used 94% rss 1.8GB',
    rootCause: 'Unbounded product image cache after CDN outage; restart only delayed recurrence.',
    logs: ['{"level":"warn","msg":"heap usage 94% (1.79GB/1.9GB)","gcPauseMs":840}'],
    action: 'RESTART_SERVICE',
    outcome: 'ESCALATED',
    confidence: 0.6,
    before: { responseTime: 1900, errorRate: 9, cpuUsage: 71, memoryUsage: 94 },
    after: { responseTime: 1650, errorRate: 7, cpuUsage: 69, memoryUsage: 91 },
  },
  {
    app: 'payments',
    daysAgo: 26,
    mttdMin: 2.5,
    mttrMin: 3.0,
    title: 'Acquirer authorisation calls timing out intermittently',
    category: 'HTTP_ERRORS',
    severity: 'P1',
    signature: 'POST /authorise 504 upstream acquirer',
    rootCause: 'Acquirer sandbox rate limiting; bounded retry with jitter recovered.',
    logs: [
      '{"level":"error","msg":"upstream acquirer 504 Gateway Timeout","attempt":1,"merchantRef":"[REDACTED:id]"}',
    ],
    action: 'RETRY_API',
    outcome: 'SUCCESS',
    confidence: 0.74,
    before: { responseTime: 2900, errorRate: 18, cpuUsage: 33, memoryUsage: 47 },
    after: healthyAfter,
  },
  {
    app: 'payments',
    daysAgo: 18,
    mttdMin: 1.6,
    mttrMin: 8.8,
    title: 'Refund endpoint 500s after deploy pg-v1.9.0',
    category: 'DEPLOYMENT',
    severity: 'P1',
    signature: 'RefundError: idempotency key column missing',
    rootCause: 'Migration for refunds.idempotency_key not applied before deploy pg-v1.9.0.',
    logs: [
      '{"level":"error","msg":"column \\"idempotency_key\\" of relation \\"refunds\\" does not exist"}',
    ],
    deploy: { version: 'pg-v1.9.0', previousVersion: 'pg-v1.8.3', notes: 'Idempotent refunds' },
    action: 'ROLLBACK_DEPLOYMENT',
    outcome: 'SUCCESS',
    confidence: 0.84,
    before: { responseTime: 320, errorRate: 27, cpuUsage: 30, memoryUsage: 45 },
    after: healthyAfter,
    approvedBy: 'admin',
    humanConfirmed: true,
  },
  {
    app: 'payments',
    daysAgo: 9,
    mttdMin: 0.7,
    mttrMin: 2.4,
    title: 'payments-gateway CPU saturated by TLS renegotiation storm',
    category: 'CPU',
    severity: 'P1',
    signature: 'cpu 97% tls handshakes/s 2400',
    rootCause:
      'Client library disabled keep-alive; restart cleared stuck sockets while fix shipped.',
    logs: ['{"level":"warn","msg":"cpu 97% for 120s","tlsHandshakesPerSec":2400}'],
    action: 'RESTART_SERVICE',
    outcome: 'SUCCESS',
    confidence: 0.69,
    before: { responseTime: 1400, errorRate: 5, cpuUsage: 97, memoryUsage: 50 },
    after: healthyAfter,
  },
  {
    app: 'payments',
    daysAgo: 3,
    mttdMin: 1.3,
    mttrMin: null,
    title: 'Restart did not fix 3DS callback failures (escalated)',
    category: 'CONFIGURATION',
    severity: 'P2',
    signature: '3DS callback signature mismatch',
    rootCause: 'Rotated 3DS webhook secret not propagated to staging config.',
    logs: [
      '{"level":"error","msg":"3DS callback rejected: signature mismatch","kid":"3ds-2026-11"}',
    ],
    action: 'RESTART_SERVICE',
    outcome: 'FAILED',
    confidence: 0.48,
    before: { responseTime: 300, errorRate: 12, cpuUsage: 31, memoryUsage: 46 },
    after: { responseTime: 298, errorRate: 12, cpuUsage: 30, memoryUsage: 46 },
    correctedRootCause:
      'Stale 3DS webhook secret in config; RESTORE_CONFIGURATION from the rotated snapshot is the fix.',
  },
  {
    app: 'inventory',
    daysAgo: 27,
    mttdMin: 3.1,
    mttrMin: 6.0,
    title: 'Nightly reconciliation worker stuck on warehouse WH-HYD-02 feed',
    category: 'WORKER',
    severity: 'P2',
    signature: 'worker heartbeat missing stock-reconcile',
    rootCause: 'SFTP read hung without timeout on a truncated CSV from WH-HYD-02.',
    logs: [
      '{"level":"error","msg":"stock-reconcile no heartbeat for 300s","feed":"WH-HYD-02/stock_20261120.csv"}',
    ],
    action: 'WORKER_RECOVERY',
    outcome: 'SUCCESS',
    confidence: 0.77,
    before: { responseTime: 190, errorRate: 0, cpuUsage: 12, memoryUsage: 40 },
    after: healthyAfter,
  },
  {
    app: 'inventory',
    daysAgo: 20,
    mttdMin: 1.9,
    mttrMin: 4.5,
    title: 'inventory-sync API latency 2.6s during delta replay',
    category: 'LATENCY',
    severity: 'P3',
    signature: 'GET /stock p95 2600ms',
    rootCause: 'Delta replay saturated Mongo connection pool; transient.',
    logs: ['{"level":"warn","msg":"mongo pool wait 1800ms","op":"find stock_levels"}'],
    action: 'RETRY_API',
    outcome: 'SUCCESS',
    confidence: 0.63,
    before: { responseTime: 2610, errorRate: 1, cpuUsage: 58, memoryUsage: 62 },
    after: healthyAfter,
  },
  {
    app: 'inventory',
    daysAgo: 15,
    mttdMin: 1.0,
    mttrMin: 9.5,
    title: 'Stock API returning 500 after deploy inv-3.4.0',
    category: 'DEPLOYMENT',
    severity: 'P1',
    signature: 'ZodError: sku expected string received number',
    rootCause: 'inv-3.4.0 tightened SKU validation; numeric SKUs from WH-BLR-01 rejected.',
    logs: [
      '{"level":"error","msg":"ZodError: sku: Expected string, received number","warehouse":"WH-BLR-01"}',
    ],
    deploy: { version: 'inv-3.4.0', previousVersion: 'inv-3.3.2', notes: 'Strict SKU schema' },
    action: 'ROLLBACK_DEPLOYMENT',
    outcome: 'SUCCESS',
    confidence: 0.83,
    before: { responseTime: 210, errorRate: 31, cpuUsage: 29, memoryUsage: 44 },
    after: healthyAfter,
    approvedBy: 'devops',
    humanConfirmed: true,
  },
  {
    app: 'inventory',
    daysAgo: 10,
    mttdMin: 2.0,
    mttrMin: null,
    title: 'inventory-sync memory pressure from oversized delta batch',
    category: 'MEMORY',
    severity: 'P2',
    signature: 'heap used 92% batch size 250000',
    rootCause: 'Upstream sent a 250k-row delta; worker loads full batch into memory.',
    logs: ['{"level":"warn","msg":"heap 92% while processing batch","rows":250000}'],
    action: 'WORKER_RECOVERY',
    outcome: 'FAILED',
    confidence: 0.55,
    before: { responseTime: 900, errorRate: 3, cpuUsage: 64, memoryUsage: 92 },
    after: { responseTime: 880, errorRate: 3, cpuUsage: 63, memoryUsage: 91 },
  },
  {
    app: 'shopnest',
    daysAgo: 2,
    mttdMin: 0.6,
    mttrMin: 1.9,
    title: 'checkout-api unavailable after node crash (OOM kill)',
    category: 'AVAILABILITY',
    severity: 'P0',
    signature: 'connect ECONNREFUSED checkout-api:4100',
    rootCause: 'Container OOM-killed during image cache warmup; restart restored service.',
    logs: [
      '{"level":"fatal","msg":"process exited: SIGKILL (OOM)"}',
      'connect ECONNREFUSED checkout-api:4100',
    ],
    action: 'RESTART_SERVICE',
    outcome: 'SUCCESS',
    confidence: 0.85,
    before: { responseTime: 0, errorRate: 100, cpuUsage: 0, memoryUsage: 0 },
    after: healthyAfter,
  },
  {
    app: 'payments',
    daysAgo: 1,
    mttdMin: 1.1,
    mttrMin: 3.6,
    title: 'Webhook fan-out queue backlog (worker unhealthy)',
    category: 'WORKER',
    severity: 'P3',
    signature: 'worker heartbeat missing webhook-dispatch',
    rootCause: 'Dispatcher worker deadlocked on a closed Redis-less lease; recovered by restart.',
    logs: [
      '{"level":"error","msg":"webhook-dispatch lease renewal failed, worker stalled","backlog":4120}',
    ],
    action: 'WORKER_RECOVERY',
    outcome: 'SUCCESS',
    confidence: 0.76,
    before: { responseTime: 220, errorRate: 0, cpuUsage: 22, memoryUsage: 41 },
    after: healthyAfter,
  },
  {
    app: 'inventory',
    daysAgo: 1,
    mttdMin: 1.4,
    mttrMin: 5.2,
    title: 'Invalid feature-flag config disabled stock reservations',
    category: 'CONFIGURATION',
    severity: 'P1',
    signature: 'reservations disabled by flag RESERVE_V2=maybe',
    rootCause:
      'Config snapshot cfg-inv-0907 set RESERVE_V2 to an invalid value; parser defaulted to off.',
    logs: ['{"level":"error","msg":"invalid flag value RESERVE_V2=maybe, defaulting to false"}'],
    action: 'RESTORE_CONFIGURATION',
    outcome: 'SUCCESS',
    confidence: 0.82,
    before: { responseTime: 205, errorRate: 14, cpuUsage: 27, memoryUsage: 43 },
    after: healthyAfter,
    approvedBy: 'admin',
    humanConfirmed: true,
  },
];

/** Local-dev-only demo users (spec §24). Passwords come from env or are generated; never hard-coded here. */
export const SEED_USERS = [
  { key: 'admin', name: 'Ananya Rao', email: 'admin@phoenix.local', role: 'ADMIN' as const },
  { key: 'devops', name: 'Vikram Reddy', email: 'devops@phoenix.local', role: 'DEVOPS' as const },
  { key: 'viewer', name: 'Sara Khan', email: 'viewer@phoenix.local', role: 'VIEWER' as const },
];

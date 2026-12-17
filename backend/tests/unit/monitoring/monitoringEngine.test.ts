import { describe, expect, it, vi } from 'vitest';
import { DOMAIN_EVENTS, type MetricEvent } from '@phoenix/shared';
import {
  MonitoringEngine,
  buildMetric,
  intervalFor,
  joinUrl,
  type HttpProbe,
  type HttpProbeResult,
  type MonitoredApp,
} from '../../../src/engines/monitoringEngine';
import { MonitoringAgent } from '../../../src/agents/monitoringAgent';
import { ShopNestCollector } from '../../../src/integrations/monitoring/shopNestCollector';

const APP_ID = '65f1a2b3c4d5e6f708192a3b';
const OTHER_ID = '65f1a2b3c4d5e6f708192a3c';

const shopnest: MonitoredApp = {
  id: APP_ID,
  name: 'ShopNest',
  baseUrl: 'http://demo-app:4100/',
  environment: 'demo',
  healthEndpoint: '/health',
  endpoints: ['/api/products', '/api/checkout'],
};

function fakeClock(start = Date.parse('2026-12-17T10:00:00.000Z')) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

function scriptedProbe(map: (url: string) => HttpProbeResult): HttpProbe & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    probe: async (req) => {
      calls.push(req.url);
      return map(req.url);
    },
  };
}

const ok = (ms = 40, body: unknown = { status: 'ok', cpuUsage: 12, memoryUsage: 31 }): HttpProbeResult => ({
  statusCode: 200,
  durationMs: ms,
  body,
});

describe('monitoring helpers', () => {
  it('uses 5s for demo apps, default 30s, min 5s', () => {
    expect(intervalFor({ environment: 'demo', monitoringIntervalMs: 60_000 })).toBe(5000);
    expect(intervalFor({ environment: 'prod' })).toBe(30_000);
    expect(intervalFor({ environment: 'prod', monitoringIntervalMs: 1000 })).toBe(5000);
    expect(intervalFor({ environment: 'staging', monitoringIntervalMs: 12_000 })).toBe(12_000);
  });

  it('joins URLs without double slashes', () => {
    expect(joinUrl('http://demo-app:4100/', '/health')).toBe('http://demo-app:4100/health');
  });

  it('computes responseTime, errorRate, cpu/memory and status from a probe cycle', () => {
    const at = Date.parse('2026-12-17T10:00:00.000Z');
    const healthy = buildMetric(shopnest, ok(30), [ok(80), ok(60)], at, 2000);
    expect(healthy).toMatchObject({ status: 'healthy', errorRate: 0, responseTime: 80, cpuUsage: 12, memoryUsage: 31 });

    const db = buildMetric(
      shopnest,
      { statusCode: 503, durationMs: 2510, body: { status: 'down' } },
      [ok(10), { statusCode: 500, durationMs: 5004 }],
      at,
      2000,
    );
    expect(db).toMatchObject({ status: 'unhealthy', responseTime: 5004, statusCode: 503 });
    expect(db.errorRate).toBeCloseTo(66.7, 1);

    const slow = buildMetric(shopnest, ok(3600), [], at, 2000);
    expect(slow.status).toBe('degraded');
    const refused = buildMetric(shopnest, { statusCode: null, durationMs: 3, error: 'ECONNREFUSED' }, [], at, 2000);
    expect(refused).toMatchObject({ status: 'unhealthy', errorRate: 100, cpuUsage: null });
  });
});

describe('MonitoringEngine (pull)', () => {
  it('probes health and extra endpoints and records a schema-valid metric', async () => {
    const clock = fakeClock();
    const probe = scriptedProbe(() => ok());
    const recorded: MetricEvent[] = [];
    const engine = new MonitoringEngine({ probe, metrics: { recordMetric: (m) => void recorded.push(m) }, clock });
    engine.register(shopnest);
    const m = await engine.probeOnce(APP_ID);
    expect(probe.calls).toEqual([
      'http://demo-app:4100/health',
      'http://demo-app:4100/api/products',
      'http://demo-app:4100/api/checkout',
    ]);
    expect(m?.status).toBe('healthy');
    expect(recorded).toHaveLength(1);
  });

  it('treats a throwing probe (e.g. SSRF block / timeout) as a failed request', async () => {
    const probe: HttpProbe = {
      probe: async () => {
        throw new Error('timeout after 5000ms');
      },
    };
    const engine = new MonitoringEngine({ probe, metrics: { recordMetric: () => undefined } });
    engine.register({ ...shopnest, endpoints: [] });
    const m = await engine.probeOnce(APP_ID);
    expect(m).toMatchObject({ status: 'unhealthy', errorRate: 100 });
  });

  it('emits health changes HEALTHY→UNHEALTHY with a 1/app/s throttle and catches up later', async () => {
    const clock = fakeClock();
    let mode: 'ok' | 'down' | 'slow' = 'ok';
    const probe = scriptedProbe(() =>
      mode === 'ok' ? ok() : mode === 'slow' ? ok(3000) : { statusCode: 503, durationMs: 20, body: { status: 'down' } },
    );
    const changes: string[] = [];
    const broadcasts: MetricEvent[] = [];
    const engine = new MonitoringEngine({
      probe,
      metrics: { recordMetric: () => undefined },
      clock,
      listener: {
        onHealthChanged: (c) => changes.push(`${c.from}->${c.to}`),
        onMetricBroadcast: (m) => broadcasts.push(m),
      },
    });
    engine.register({ ...shopnest, endpoints: [] });
    await engine.probeOnce(APP_ID);
    expect(changes).toEqual(['UNKNOWN->HEALTHY']);
    mode = 'down';
    clock.advance(200);
    await engine.probeOnce(APP_ID); // throttled: within 1s of previous emit
    expect(changes).toEqual(['UNKNOWN->HEALTHY']);
    expect(engine.healthOf(APP_ID)).toBe('UNHEALTHY');
    expect(broadcasts).toHaveLength(1);
    clock.advance(1000);
    await engine.probeOnce(APP_ID);
    expect(changes).toEqual(['UNKNOWN->HEALTHY', 'HEALTHY->UNHEALTHY']);
    mode = 'slow';
    clock.advance(1000);
    await engine.probeOnce(APP_ID);
    expect(changes.at(-1)).toBe('UNHEALTHY->DEGRADED');
    expect(broadcasts).toHaveLength(3);
  });

  it('schedules each app at its interval and stops cleanly', async () => {
    const timers = { setInterval: vi.fn(() => 'h1'), clearInterval: vi.fn() };
    const engine = new MonitoringEngine({ probe: scriptedProbe(() => ok()), metrics: { recordMetric: () => undefined }, timers });
    engine.register(shopnest);
    engine.register({ ...shopnest, id: OTHER_ID, environment: 'prod', monitoringIntervalMs: 45_000 });
    engine.start();
    expect(timers.setInterval.mock.calls.map((c) => (c as unknown[])[1])).toEqual([5000, 45_000]);
    engine.stop();
    expect(timers.clearInterval).toHaveBeenCalledTimes(2);
  });
});

describe('MonitoringEngine (push ingest)', () => {
  const metric = (applicationId: string): MetricEvent => ({
    service: 'checkout-api',
    applicationId,
    responseTime: 4500,
    errorRate: 35,
    cpuUsage: 92,
    memoryUsage: 85,
    status: 'unhealthy',
    timestamp: '2026-12-17T10:00:05.000Z',
  });

  it('validates the batch and only accepts entries for the authenticated app', async () => {
    const recorded: MetricEvent[] = [];
    const logs: unknown[] = [];
    const engine = new MonitoringEngine({
      probe: scriptedProbe(() => ok()),
      metrics: { recordMetric: (m) => void recorded.push(m) },
      logs: { recordLogs: (l) => void logs.push(...l) },
    });
    const res = await engine.ingest(
      {
        metrics: [metric(APP_ID), metric(OTHER_ID)],
        logs: [
          {
            applicationId: APP_ID,
            service: 'checkout-api',
            level: 'error',
            message: 'ECONNTIMEOUT pg-primary.internal:5432 after 5000ms',
            timestamp: '2026-12-17T10:00:04.120Z',
          },
        ],
      },
      APP_ID,
    );
    expect(res).toMatchObject({ acceptedMetrics: 1, acceptedLogs: 1, rejected: 1 });
    expect(recorded).toHaveLength(1);
    expect(logs).toHaveLength(1);
  });

  it('rejects malformed batches without recording anything', async () => {
    const recorded: MetricEvent[] = [];
    const engine = new MonitoringEngine({ probe: scriptedProbe(() => ok()), metrics: { recordMetric: (m) => void recorded.push(m) } });
    const res = await engine.ingest({ metrics: [{ ...metric(APP_ID), errorRate: 140 }], extra: true }, APP_ID);
    expect(res.acceptedMetrics).toBe(0);
    expect(res.errors.length).toBeGreaterThan(0);
    expect(recorded).toHaveLength(0);
  });
});

describe('MonitoringAgent', () => {
  it('publishes metric.recorded and app.health_changed on the bus', async () => {
    const events: Array<[string, unknown]> = [];
    const engine = new MonitoringEngine({ probe: scriptedProbe(() => ok()), metrics: { recordMetric: () => undefined } });
    new MonitoringAgent(engine, { emit: (e, p) => void events.push([e, p]) });
    engine.register({ ...shopnest, endpoints: [] });
    await engine.probeOnce(APP_ID);
    expect(events.map((e) => e[0])).toEqual([DOMAIN_EVENTS.METRIC_RECORDED, DOMAIN_EVENTS.APP_HEALTH_CHANGED]);
  });
});

describe('ShopNestCollector', () => {
  it('maps signed /control/logs output to LogEvents and advances its cursor', async () => {
    const paths: string[] = [];
    const collector = new ShopNestCollector(
      {
        request: async (_m, path) => {
          paths.push(path);
          return {
            status: 200,
            body: {
              logs: [
                { level: 'error', message: 'ECONNTIMEOUT pg-primary.internal:5432 after 5000ms', timestamp: '2026-12-17T10:00:04.120Z' },
                { level: 'warn', message: 'pg pool exhausted', timestamp: '2026-12-17T10:00:03.000Z', context: { pool: { max: 2 } } },
              ],
            },
          };
        },
      },
      { id: APP_ID, name: 'ShopNest' },
    );
    const logs = await collector.pollLogs();
    expect(logs).toHaveLength(2);
    expect(logs[0]).toMatchObject({ applicationId: APP_ID, level: 'error' });
    await collector.pollLogs();
    expect(paths[1]).toContain(`since=${encodeURIComponent('2026-12-17T10:00:04.120Z')}`);
  });
});

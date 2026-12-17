import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { demoStateSchema } from '@phoenix/shared';
import { createDemoApp, type DemoApp } from '../src/app';
import { sleep } from '../src/faults';
import { TEST_KEY, signedGet, signedPost } from './helpers';

let demo: DemoApp;

beforeEach(() => {
  const rssMb = Math.ceil(process.memoryUsage().rss / 1024 / 1024);
  demo = createDemoApp({
    controlKey: TEST_KEY,
    faults: {
      dbTimeoutMs: 60,
      healthDbTimeoutMs: 40,
      slowLatencyMs: 250,
      samplerIntervalMs: 100,
      memoryLimitMb: rssMb + 96,
    },
  });
});
afterEach(() => demo.close());

const get = (path: string) => request(demo.app).get(path);

async function healthyBaseline(): Promise<void> {
  const h = await get('/health');
  expect(h.status).toBe(200);
  expect(h.body, JSON.stringify(h.body)).toMatchObject({ status: 'ok' });
  for (const p of ['/api/products', '/api/orders', '/api/checkout']) expect((await get(p)).status).toBe(200);
}

describe('ShopNest baseline', () => {
  it('serves catalogue, orders, checkout, health and Prometheus metrics', async () => {
    await healthyBaseline();
    const products = await get('/api/products');
    expect(products.body.items.length).toBeGreaterThan(5);
    const metrics = await get('/metrics');
    expect(metrics.status).toBe(200);
    expect(metrics.text).toContain('http_requests_total');
    expect(metrics.text).toContain('shopnest_fault_active');
  });

  it('GET /control/state matches demoStateSchema', async () => {
    const res = await signedGet(demo.app, '/control/state');
    expect(demoStateSchema.parse(res.body).activeFaults).toEqual([]);
  });

  it('rejects invalid fault payloads', async () => {
    const res = await signedPost(demo.app, '/control/fault', { scenario: 'NOPE' });
    expect(res.status).toBe(400);
  });
});

describe('fault scenarios produce real behaviour and are cleared by their mapped action', () => {
  it('DB_TIMEOUT: checkout 500 + ECONNTIMEOUT logs + health 503; restart does NOT fix, rollback does', async () => {
    await signedPost(demo.app, '/control/fault', { scenario: 'DB_TIMEOUT' });
    const co = await get('/api/checkout');
    expect(co.status).toBe(500);
    expect(co.body.code).toBe('ECONNTIMEOUT');
    expect((await get('/api/products')).status).toBe(500);
    const h = await get('/health');
    expect(h.status).toBe(503);
    expect(h.body.checks.database).toBe('timeout');
    const logs = await signedGet(demo.app, '/control/logs');
    const messages: string[] = logs.body.logs.map((l: { message: string }) => l.message);
    expect(messages.some((m) => m.includes('ECONNTIMEOUT pg-primary.internal:5432 after 60ms'))).toBe(true);
    expect(logs.body.logs.find((l: { level: string }) => l.level === 'error')).toBeTruthy();

    const restart = await signedPost(demo.app, '/control/restart');
    expect(restart.body.cleared).toEqual([]);
    expect((await get('/api/checkout')).status).toBe(500);

    const rb = await signedPost(demo.app, '/control/rollback');
    expect(rb.body.cleared).toEqual(['DB_TIMEOUT']);
    await healthyBaseline();
  });

  it('FAILED_DEPLOYMENT: records v2.3.1 (prev v2.3.0), starts DB timeouts; rollback restores v2.3.0', async () => {
    await signedPost(demo.app, '/control/fault', { scenario: 'FAILED_DEPLOYMENT' });
    const state = demoStateSchema.parse((await signedGet(demo.app, '/control/state')).body);
    expect(state.version).toBe('v2.3.1');
    expect(state.previousVersion).toBe('v2.3.0');
    expect(state.activeFaults).toEqual(expect.arrayContaining(['FAILED_DEPLOYMENT', 'DB_TIMEOUT']));
    const deps = await signedGet(demo.app, '/control/deployments');
    const last = deps.body.deployments.at(-1);
    expect(last).toMatchObject({ version: 'v2.3.1', previousVersion: 'v2.3.0' });
    expect((await get('/api/checkout')).status).toBe(500);

    const rb = await signedPost(demo.app, '/control/rollback');
    expect(rb.body.cleared).toEqual(expect.arrayContaining(['FAILED_DEPLOYMENT', 'DB_TIMEOUT']));
    expect(rb.body.state.version).toBe('v2.3.0');
    const deps2 = await signedGet(demo.app, '/control/deployments');
    const statuses = deps2.body.deployments.map((d: { version: string; status: string }) => `${d.version}:${d.status}`);
    expect(statuses).toContain('v2.3.1:ROLLED_BACK');
    await healthyBaseline();
  });

  it('SERVER_UNAVAILABLE: health and APIs return 503; restart fixes', async () => {
    await signedPost(demo.app, '/control/fault', { scenario: 'SERVER_UNAVAILABLE' });
    expect((await get('/health')).status).toBe(503);
    expect((await get('/api/products')).status).toBe(503);
    expect((await signedPost(demo.app, '/control/rollback')).body.cleared).toEqual([]);
    expect((await signedPost(demo.app, '/control/restart')).body.cleared).toEqual(['SERVER_UNAVAILABLE']);
    await healthyBaseline();
  });

  it('HTTP_500: configurable error rate; restart fixes', async () => {
    await signedPost(demo.app, '/control/fault', { scenario: 'HTTP_500', intensity: 0.5 });
    const statuses: number[] = [];
    for (let i = 0; i < 10; i += 1) statuses.push((await get('/api/products')).status);
    expect(statuses.filter((s) => s === 500)).toHaveLength(5);
    await signedPost(demo.app, '/control/restart');
    await healthyBaseline();
  });

  it('SLOW_API: injected latency on health and APIs; restart fixes', async () => {
    await signedPost(demo.app, '/control/fault', { scenario: 'SLOW_API' });
    const t0 = Date.now();
    await get('/api/orders');
    expect(Date.now() - t0).toBeGreaterThanOrEqual(240);
    await signedPost(demo.app, '/control/restart');
    const t1 = Date.now();
    await get('/api/orders');
    expect(Date.now() - t1).toBeLessThan(200);
  });

  it('INVALID_CONFIG: checkout fails with ConfigValidationError; only config restore fixes', async () => {
    await signedPost(demo.app, '/control/fault', { scenario: 'INVALID_CONFIG' });
    const co = await get('/api/checkout');
    expect(co.status).toBe(500);
    expect(co.body.code).toBe('CONFIG_INVALID');
    expect((await get('/health')).body.status).toBe('degraded');
    expect((await signedPost(demo.app, '/control/restart')).body.cleared).toEqual([]);
    const fix = await signedPost(demo.app, '/control/config/restore');
    expect(fix.body.cleared).toEqual(['INVALID_CONFIG']);
    expect(fix.body.state.configVersion).toBe('cfg-2026.12.09-r14');
    await healthyBaseline();
  });

  it('HIGH_CPU: bounded busy loop raises CPU and stalls worker; worker restart fixes', async () => {
    await signedPost(demo.app, '/control/fault', { scenario: 'HIGH_CPU' });
    await sleep(450);
    const h = await get('/health');
    expect(h.body.cpuUsage).toBeGreaterThan(50);
    expect(h.body.checks.worker).toBe('stalled');
    expect(h.body.status).toBe('degraded');
    const fix = await signedPost(demo.app, '/control/worker/restart');
    expect(fix.body.cleared).toEqual(['HIGH_CPU']);
    await sleep(350);
    const after = await get('/health');
    expect(after.body.cpuUsage).toBeLessThan(50);
    expect(after.body.status).toBe('ok');
  });

  it('HIGH_CPU auto-stops at its watchdog bound', async () => {
    demo.close();
    demo = createDemoApp({ controlKey: TEST_KEY, faults: { cpuMaxDurationMs: 150, samplerIntervalMs: 100 } });
    await signedPost(demo.app, '/control/fault', { scenario: 'HIGH_CPU' });
    expect(demo.faults.isActive('HIGH_CPU')).toBe(true);
    await sleep(400);
    expect(demo.faults.isActive('HIGH_CPU')).toBe(false);
  });

  it('HIGH_MEMORY: bounded allocation pushes memory over 90%; restart releases it', async () => {
    await signedPost(demo.app, '/control/fault', { scenario: 'HIGH_MEMORY' });
    await sleep(600);
    const h = await get('/health');
    expect(h.body.memoryUsage).toBeGreaterThan(90);
    expect(h.body.status).toBe('degraded');
    const fix = await signedPost(demo.app, '/control/restart');
    expect(fix.body.cleared).toEqual(['HIGH_MEMORY']);
    const after = await get('/health');
    expect(after.body.memoryUsage).toBeLessThan(90);
  });
});

describe('stubborn faults and reset', () => {
  it('stubborn: first mapped fix does not clear; second does', async () => {
    await signedPost(demo.app, '/control/fault', { scenario: 'FAILED_DEPLOYMENT', stubborn: true });
    const first = await signedPost(demo.app, '/control/rollback');
    expect(first.body.persisted).toBe(true);
    expect(first.body.cleared).toEqual([]);
    expect((await get('/api/checkout')).status).toBe(500);
    const second = await signedPost(demo.app, '/control/rollback');
    expect(second.body.persisted).toBe(false);
    expect(second.body.cleared.length).toBeGreaterThan(0);
    await healthyBaseline();
  });

  it('reset clears everything back to baseline', async () => {
    await signedPost(demo.app, '/control/fault', { scenario: 'FAILED_DEPLOYMENT', stubborn: true });
    await signedPost(demo.app, '/control/fault', { scenario: 'INVALID_CONFIG' });
    const res = await signedPost(demo.app, '/control/reset');
    expect(res.body.state).toMatchObject({ version: 'v2.3.0', activeFaults: [], stubborn: false });
    await healthyBaseline();
  });
});

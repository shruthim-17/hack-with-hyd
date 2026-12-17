import { describe, expect, it } from 'vitest';
import { INGEST_TOKEN_HEADER, ingestBatchSchema } from '@phoenix/shared';
import { MonitoringAgent, type FetchLike } from '../src/agent';
import { loadConfig } from '../src/config';
import { HostSampler, type HostSource } from '../src/sampler';

const env = {
  PHOENIX_URL: 'http://localhost:4000/',
  PHOENIX_INGEST_TOKEN: 'test-ingest-token-not-real',
  APPLICATION_ID: '65f1a2b3c4d5e6f708192a3b',
  SERVICE_NAME: 'checkout-api',
  INTERVAL_MS: '5000',
};

describe('config', () => {
  it('parses env and applies defaults', () => {
    const c = loadConfig(env);
    expect(c.INTERVAL_MS).toBe(5000);
    expect(c.MAX_BACKOFF_MS).toBe(60_000);
  });
  it('rejects bad config without echoing the token', () => {
    expect(() => loadConfig({ ...env, PHOENIX_INGEST_TOKEN: 'short' })).toThrow(/PHOENIX_INGEST_TOKEN/);
    try {
      loadConfig({ ...env, PHOENIX_INGEST_TOKEN: 'short' });
    } catch (e) {
      expect(String(e)).not.toContain('short"');
    }
  });
});

describe('HostSampler', () => {
  it('computes CPU from os time deltas and memory from free/total', () => {
    let busy = 1000;
    let idle = 1000;
    const host: HostSource = {
      cpus: () => [{ times: { user: busy, nice: 0, sys: 0, idle, irq: 0 } }],
      totalmem: () => 1000,
      freemem: () => 250,
    };
    const s = new HostSampler(host);
    busy += 90;
    idle += 10;
    expect(s.sample()).toEqual({ cpuUsage: 90, memoryUsage: 75 });
  });
});

describe('MonitoringAgent', () => {
  const sampler = { sample: () => ({ cpuUsage: 92, memoryUsage: 61 }) };

  it('posts a valid ingest batch with the ingest-token header', async () => {
    const calls: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    const fetch: FetchLike = async (url, init) => {
      calls.push({ url, headers: init.headers, body: init.body });
      return { status: 202, ok: true };
    };
    const agent = new MonitoringAgent({ config: loadConfig(env), fetch, sampler, now: () => Date.parse('2026-12-17T10:00:00Z') });
    await agent.tick();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('http://localhost:4000/api/monitoring/events');
    expect(calls[0]!.headers[INGEST_TOKEN_HEADER]).toBe(env.PHOENIX_INGEST_TOKEN);
    const batch = ingestBatchSchema.parse(JSON.parse(calls[0]!.body));
    expect(batch.metrics[0]).toMatchObject({ cpuUsage: 92, status: 'degraded', service: 'checkout-api' });
    expect(agent.pending).toBe(0);
  });

  it('backs off exponentially on failure, buffers, and delivers everything on recovery', async () => {
    let now = 0;
    let up = false;
    let sent = 0;
    const fetch: FetchLike = async (_u, init) => {
      if (!up) throw new Error('connect ECONNREFUSED 127.0.0.1:4000');
      sent += (JSON.parse(init.body) as { metrics: unknown[] }).metrics.length;
      return { status: 202, ok: true };
    };
    const agent = new MonitoringAgent({ config: loadConfig(env), fetch, sampler, now: () => now, random: () => 0.5 });
    expect(agent.backoffMs(1)).toBe(5000);
    expect(agent.backoffMs(3)).toBe(20_000);
    expect(agent.backoffMs(10)).toBe(60_000);

    await agent.tick(); // fails → backoff 5s
    expect(agent.consecutiveFailures).toBe(1);
    now += 1000;
    await agent.tick(); // still in backoff, no attempt
    expect(agent.consecutiveFailures).toBe(1);
    expect(agent.pending).toBe(2);
    now += 5000;
    await agent.tick(); // attempt, fails again → 10s
    expect(agent.consecutiveFailures).toBe(2);
    up = true;
    now += 10_000;
    await agent.tick();
    expect(sent).toBe(4);
    expect(agent.pending).toBe(0);
    expect(agent.consecutiveFailures).toBe(0);
  });

  it('drops batches rejected with a non-retryable 4xx', async () => {
    const fetch: FetchLike = async () => ({ status: 401, ok: false });
    const agent = new MonitoringAgent({ config: loadConfig(env), fetch, sampler });
    await agent.tick();
    expect(agent.pending).toBe(0);
  });
});

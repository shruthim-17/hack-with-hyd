import { describe, expect, it } from 'vitest';
import {
  DOMAIN_EVENTS,
  failureDetectedSchema,
  type FailureDetected,
  type LogEvent,
  type MetricEvent,
} from '@phoenix/shared';
import {
  DetectionEngine,
  defaultDetectionRules,
  fingerprintOf,
  normaliseSignature,
  type DetectionRepo,
  type RecentDeployment,
} from '../../../src/engines/detectionEngine';
import { DetectionAgent } from '../../../src/agents/detectionAgent';

const APP_ID = '65f1a2b3c4d5e6f708192a3b';
const T0 = Date.parse('2026-12-17T10:00:00.000Z');

function setup(opts: { deploy?: RecentDeployment; demo?: boolean } = {}) {
  let now = T0;
  const clock = { now: () => now };
  const open = new Map<string, string>();
  const resolved = new Map<string, Date>();
  const attached: Array<{ incidentId: string; failure: FailureDetected }> = [];
  const repo: DetectionRepo = {
    findOpenIncidentByFingerprint: async (fp) => (open.has(fp) ? { id: open.get(fp)! } : null),
    lastResolvedAt: async (fp) => resolved.get(fp) ?? null,
    findRecentDeployment: async (_id, since) =>
      opts.deploy && Date.parse(opts.deploy.deployedAt) >= since.getTime() ? opts.deploy : null,
    attachEvidence: async (incidentId, failure) => void attached.push({ incidentId, failure }),
  };
  const rules = defaultDetectionRules(opts.demo ?? true);
  const engine = new DetectionEngine({ repo, rules: () => rules, clock });
  return {
    engine,
    open,
    resolved,
    attached,
    rules,
    advance: (ms: number) => (now += ms),
    now: () => now,
  };
}

const sample = (at: number, over: Partial<MetricEvent> = {}): MetricEvent => ({
  service: 'ShopNest',
  applicationId: APP_ID,
  responseTime: 60,
  errorRate: 0,
  cpuUsage: 14,
  memoryUsage: 32,
  status: 'healthy',
  timestamp: new Date(at).toISOString(),
  ...over,
});
const bad = (at: number): MetricEvent =>
  sample(at, { responseTime: 5004, errorRate: 66.7, status: 'unhealthy', statusCode: 503 });

const dbLogs = (at: number, n = 3): LogEvent[] =>
  Array.from({ length: n }, (_, i) => ({
    applicationId: APP_ID,
    service: 'ShopNest',
    level: 'error' as const,
    message: 'ECONNTIMEOUT pg-primary.internal:5432 after 5000ms',
    timestamp: new Date(at + i * 10).toISOString(),
  }));

describe('signatures and fingerprints', () => {
  it('normalises volatile parts so repeated failures share a signature', () => {
    expect(normaliseSignature('ECONNTIMEOUT pg-primary.internal:5432 after 5000ms')).toBe(
      normaliseSignature('ECONNTIMEOUT pg-primary.internal:5432 after 2500ms'),
    );
    expect(fingerprintOf(APP_ID, 'DATABASE', 'x')).toMatch(/^[a-f0-9]{64}$/);
    expect(fingerprintOf(APP_ID, 'DATABASE', 'x')).not.toBe(fingerprintOf(APP_ID, 'LATENCY', 'x'));
  });
});

describe('K of N', () => {
  it('a single breach (flap) does not raise; 2 of 3 does', async () => {
    const t = setup();
    expect((await t.engine.evaluateMetric(sample(T0))).kind).toBe('none');
    expect((await t.engine.evaluateMetric(bad(T0 + 5000))).kind).toBe('none');
    expect((await t.engine.evaluateMetric(sample(T0 + 10_000))).kind).toBe('none');
    expect((await t.engine.evaluateMetric(sample(T0 + 15_000))).kind).toBe('none');
    // Flapping on/off with gaps: bad, ok, ok, bad → never 2 within 3
    expect((await t.engine.evaluateMetric(bad(T0 + 20_000))).kind).toBe('none');
    const second = await t.engine.evaluateMetric(bad(T0 + 25_000));
    expect(second.kind).toBe('new');
    if (second.kind !== 'new') return;
    expect(failureDetectedSchema.parse(second.failure).ruleIds).toEqual(
      expect.arrayContaining(['latency', 'error_rate', 'health_unavailable']),
    );
    expect(second.failure.failureStartedAt).toBe(new Date(T0 + 20_000).toISOString());
    expect(second.failure.severity).toBe('P0');
    expect(second.failure.category).toBe('AVAILABILITY');
  });
});

describe('category inference and deploy correlation', () => {
  it('DB timeout logs + recent deploy → DATABASE with deployment evidence', async () => {
    const t = setup({
      deploy: {
        version: 'v2.3.1',
        previousVersion: 'v2.3.0',
        deployedAt: new Date(T0 - 60_000).toISOString(),
      },
    });
    await t.engine.ingestLogs(dbLogs(T0 + 1000, 2));
    await t.engine.evaluateMetric(bad(T0 + 5000));
    const out = await t.engine.evaluateMetric(bad(T0 + 10_000));
    expect(out.kind).toBe('new');
    if (out.kind !== 'new') return;
    expect(out.failure.category).toBe('DATABASE');
    expect(out.failure.severity).toBe('P0');
    expect(
      out.failure.evidenceRefs.some((r) => r.startsWith('deployment:v2.3.1 (from v2.3.0)')),
    ).toBe(true);
    expect(out.failure.signature).toBe('econntimeout pg-primary.internal:<n> after <n>ms');
    expect(out.failure.title).toBe('ShopNest: database timeouts after deploy v2.3.1');
  });

  it('errors right after a deploy with no DB signature → DEPLOYMENT', async () => {
    const t = setup({
      deploy: {
        version: 'v2.3.1',
        previousVersion: 'v2.3.0',
        deployedAt: new Date(T0 - 30_000).toISOString(),
      },
    });
    const err = (at: number) => sample(at, { errorRate: 40, status: 'degraded' });
    await t.engine.evaluateMetric(err(T0));
    const out = await t.engine.evaluateMetric(err(T0 + 5000));
    expect(out.kind === 'new' && out.failure.category).toBe('DEPLOYMENT');
  });

  it('old deploys outside the window are not correlated', async () => {
    const t = setup({
      deploy: {
        version: 'v2.3.0',
        previousVersion: 'v2.2.4',
        deployedAt: new Date(T0 - 2 * 86_400_000).toISOString(),
      },
    });
    await t.engine.evaluateMetric(sample(T0, { responseTime: 3500, status: 'degraded' }));
    const out = await t.engine.evaluateMetric(
      sample(T0 + 5000, { responseTime: 3600, status: 'degraded' }),
    );
    expect(out.kind === 'new' && out.failure.category).toBe('LATENCY');
    expect(
      out.kind === 'new' && out.failure.evidenceRefs.some((r) => r.startsWith('deployment:')),
    ).toBe(false);
  });
});

describe('dedup and cooldown', () => {
  it('a duplicate fingerprint with an open incident attaches evidence instead of a new incident', async () => {
    const t = setup();
    await t.engine.ingestLogs(dbLogs(T0, 2));
    await t.engine.evaluateMetric(bad(T0 + 5000));
    const first = await t.engine.evaluateMetric(bad(T0 + 10_000));
    expect(first.kind).toBe('new');
    if (first.kind !== 'new') return;
    // Before the orchestrator persists it: suppressed as pending (no duplicate emit).
    expect((await t.engine.evaluateMetric(bad(T0 + 12_000))).kind).toBe('suppressed');
    t.open.set(first.failure.fingerprint, 'inc_0042');
    const again = await t.engine.evaluateMetric(bad(T0 + 15_000));
    expect(again).toMatchObject({ kind: 'attached', incidentId: 'inc_0042' });
    expect(t.attached).toHaveLength(1);
  });

  it('cooldown blocks a new incident for the same fingerprint right after resolution', async () => {
    const t = setup({ demo: true });
    expect(t.rules.cooldownMs).toBe(30_000);
    await t.engine.evaluateMetric(bad(T0));
    const first = await t.engine.evaluateMetric(bad(T0 + 5000));
    if (first.kind !== 'new') throw new Error('expected new');
    t.advance(60_000); // pending window elapsed
    t.resolved.set(first.failure.fingerprint, new Date(t.now() - 10_000));
    const during = await t.engine.evaluateMetric(bad(t.now()));
    expect(during).toMatchObject({ kind: 'suppressed', reason: 'cooldown' });
    t.advance(25_000);
    const after = await t.engine.evaluateMetric(bad(t.now()));
    expect(after.kind).toBe('new');
    if (after.kind === 'new') expect(after.failure.fingerprint).toBe(first.failure.fingerprint);
  });
});

describe('log rules and anomalies', () => {
  it('repeated exceptions ≥ N in window raise without metric breaches', async () => {
    const t = setup();
    const outs = await t.engine.ingestLogs(dbLogs(T0, 5));
    expect(outs[0]?.kind).toBe('new');
    if (outs[0]?.kind === 'new') {
      expect(outs[0].failure.ruleIds).toContain('repeated_exceptions');
      expect(outs[0].failure.category).toBe('DATABASE');
    }
  });

  it('EWMA flags a sustained jump above mean + kσ even under fixed thresholds', async () => {
    const t = setup();
    let at = T0;
    for (let i = 0; i < 12; i += 1) {
      const out = await t.engine.evaluateMetric(
        sample((at += 5000), { responseTime: 100 + (i % 3) * 10 }),
      );
      expect(out.kind).toBe('none');
    }
    await t.engine.evaluateMetric(sample((at += 5000), { responseTime: 1500 }));
    at += 5000;
    const out = await t.engine.evaluateMetric(sample(at, { responseTime: 1600 }));
    expect(out.kind).toBe('new');
    if (out.kind === 'new') {
      expect(out.failure.ruleIds).toEqual(['anomaly_responseTime']);
      expect(out.failure.severity).toBe('P3');
      expect(out.failure.category).toBe('LATENCY');
    }
  });
});

describe('DetectionAgent', () => {
  it('emits failure.detected for new failures only', async () => {
    const t = setup();
    const events: string[] = [];
    const handlers = new Map<string, (p: unknown) => void>();
    const agent = new DetectionAgent(t.engine, {
      emit: (e) => void events.push(e),
      on: (e, h) => void handlers.set(e, h),
    });
    agent.attach();
    expect(handlers.has(DOMAIN_EVENTS.METRIC_RECORDED)).toBe(true);
    await agent.handleMetric(bad(T0));
    await agent.handleMetric(bad(T0 + 5000));
    await agent.handleMetric(bad(T0 + 10_000));
    expect(events).toEqual([DOMAIN_EVENTS.FAILURE_DETECTED]);
  });
});

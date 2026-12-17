import {
  DEFAULTS,
  ingestBatchSchema,
  metricEventSchema,
  type AppHealth,
  type Environment,
  type LogEvent,
  type MetricEvent,
} from '@phoenix/shared';

/**
 * Monitoring engine (spec §6). Pure and dependency-injected: HTTP probing goes through an
 * `HttpProbe` (the lead wires the SSRF-safe fetch), metrics/logs go to sinks, time and timers
 * come from a `Clock`/`Timers` pair so tests can drive it deterministically.
 */

// ------------------------------------------------------------------ injected interfaces

export interface HttpProbeRequest {
  url: string;
  headers?: Record<string, string>;
  timeoutMs: number;
}
export interface HttpProbeResult {
  /** HTTP status, or null when the request failed (DNS, refused, timeout, blocked by SSRF guard). */
  statusCode: number | null;
  durationMs: number;
  /** Parsed JSON body when available (capped by the probe implementation). */
  body?: unknown;
  error?: string;
}
export interface HttpProbe {
  probe(req: HttpProbeRequest): Promise<HttpProbeResult>;
}
export interface MetricSink {
  /** Persist every metric (MonitoringMetric). */
  recordMetric(metric: MetricEvent): Promise<void> | void;
}
export interface LogSink {
  /** Persist (after redaction) every ingested log line. */
  recordLogs(logs: LogEvent[]): Promise<void> | void;
}
export interface Clock {
  now(): number;
}
export interface Timers {
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}
export interface HealthChange {
  applicationId: string;
  name: string;
  from: AppHealth;
  to: AppHealth;
  at: string;
}
export interface MonitoringListener {
  /** Every recorded metric (detection consumes this; not throttled). */
  onMetric?(metric: MetricEvent): void;
  /** Broadcast-grade metric, throttled to 1 per app per second (`metric:new`). */
  onMetricBroadcast?(metric: MetricEvent): void;
  /** Health transitions, throttled to 1 per app per second (`app:health-changed`). */
  onHealthChanged?(change: HealthChange): void;
  /** Ingested logs (detection consumes these for exception/category rules). */
  onLogs?(logs: LogEvent[]): void;
  onError?(applicationId: string, err: unknown): void;
}

export interface MonitoredApp {
  id: string;
  name: string;
  baseUrl: string;
  environment: Environment;
  monitoringIntervalMs?: number;
  healthEndpoint: string;
  endpoints: string[];
  /** Decrypted auth header supplied by the lead at probe time; never logged. */
  authHeader?: { name: string; value: string };
}

export interface MonitoringEngineDeps {
  probe: HttpProbe;
  metrics: MetricSink;
  logs?: LogSink;
  clock?: Clock;
  timers?: Timers;
  listener?: MonitoringListener;
  /** Latency threshold used to mark a responding app DEGRADED (defaults to detection rule). */
  latencyDegradedMs?: number;
  probeTimeoutMs?: number;
  throttleMs?: number;
}

// ------------------------------------------------------------------ helpers

export function intervalFor(app: Pick<MonitoredApp, 'environment' | 'monitoringIntervalMs'>): number {
  const { demo, default: def, min } = DEFAULTS.monitorIntervalMs;
  if (app.environment === 'demo') return demo;
  return Math.max(min, app.monitoringIntervalMs ?? def);
}

export function joinUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

export const metricStatusToHealth = (s: MetricEvent['status']): AppHealth =>
  s === 'healthy' ? 'HEALTHY' : s === 'degraded' ? 'DEGRADED' : s === 'unhealthy' ? 'UNHEALTHY' : 'UNKNOWN';

const pctOrNull = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : null;
const isFailure = (r: HttpProbeResult): boolean => r.statusCode === null || r.statusCode >= 500;
const round = (n: number, d = 1): number => Math.round(n * 10 ** d) / 10 ** d;

/** Per-key emit throttle (at most one emit per key per window). */
export class Throttle {
  private readonly last = new Map<string, number>();
  constructor(
    private readonly windowMs: number,
    private readonly clock: Clock,
  ) {}
  allow(key: string): boolean {
    const now = this.clock.now();
    const prev = this.last.get(key);
    if (prev !== undefined && now - prev < this.windowMs) return false;
    this.last.set(key, now);
    return true;
  }
}

/** Turns one probe cycle into a MetricEvent. Exported for tests and the verification engine. */
export function buildMetric(
  app: Pick<MonitoredApp, 'id' | 'name'>,
  health: HttpProbeResult,
  endpoints: HttpProbeResult[],
  at: number,
  latencyDegradedMs: number,
): MetricEvent {
  const all = [health, ...endpoints];
  const failures = all.filter(isFailure).length;
  const errorRate = round((failures / all.length) * 100);
  const responseTime = Math.round(Math.max(...all.map((r) => r.durationMs)));
  const body = (health.body && typeof health.body === 'object' ? health.body : {}) as Record<string, unknown>;
  const healthOk = health.statusCode !== null && health.statusCode >= 200 && health.statusCode < 300;
  const bodyStatus = typeof body.status === 'string' ? body.status.toLowerCase() : undefined;
  let status: MetricEvent['status'];
  if (!healthOk || bodyStatus === 'down' || bodyStatus === 'unhealthy') status = 'unhealthy';
  else if (errorRate > 0 || bodyStatus === 'degraded' || responseTime > latencyDegradedMs) status = 'degraded';
  else status = 'healthy';
  return metricEventSchema.parse({
    service: app.name,
    applicationId: app.id,
    responseTime,
    errorRate,
    cpuUsage: pctOrNull(body.cpuUsage),
    memoryUsage: pctOrNull(body.memoryUsage),
    status,
    statusCode: health.statusCode,
    timestamp: new Date(at).toISOString(),
  });
}

// ------------------------------------------------------------------ engine

interface AppState {
  app: MonitoredApp;
  handle: unknown;
  running: boolean;
  /** Last health actually broadcast. */
  emittedHealth: AppHealth;
  currentHealth: AppHealth;
}

export interface IngestResult {
  acceptedMetrics: number;
  acceptedLogs: number;
  rejected: number;
  errors: string[];
}

export class MonitoringEngine {
  private readonly apps = new Map<string, AppState>();
  private readonly clock: Clock;
  private readonly timers: Timers;
  private readonly throttle: Throttle;
  private readonly healthThrottle: Throttle;
  private readonly latencyDegradedMs: number;
  private readonly probeTimeoutMs: number;
  private started = false;
  listener: MonitoringListener;

  constructor(private readonly deps: MonitoringEngineDeps) {
    this.clock = deps.clock ?? { now: () => Date.now() };
    this.timers = deps.timers ?? {
      setInterval: (fn, ms) => {
        const h = setInterval(fn, ms);
        h.unref?.();
        return h;
      },
      clearInterval: (h) => clearInterval(h as NodeJS.Timeout),
    };
    const throttleMs = deps.throttleMs ?? DEFAULTS.socketThrottleMs;
    this.throttle = new Throttle(throttleMs, this.clock);
    this.healthThrottle = new Throttle(throttleMs, this.clock);
    this.latencyDegradedMs = deps.latencyDegradedMs ?? DEFAULTS.detection.latencyMs;
    this.probeTimeoutMs = deps.probeTimeoutMs ?? 5000;
    this.listener = deps.listener ?? {};
  }

  /** Register or update an app. Schedules it immediately if the engine is running. */
  register(app: MonitoredApp, initialHealth: AppHealth = 'UNKNOWN'): void {
    const existing = this.apps.get(app.id);
    if (existing) this.unschedule(existing);
    const state: AppState = existing
      ? { ...existing, app, handle: null, running: false }
      : { app, handle: null, running: false, emittedHealth: initialHealth, currentHealth: initialHealth };
    this.apps.set(app.id, state);
    if (this.started) this.schedule(state);
  }

  unregister(applicationId: string): void {
    const s = this.apps.get(applicationId);
    if (s) this.unschedule(s);
    this.apps.delete(applicationId);
  }

  has(applicationId: string): boolean {
    return this.apps.has(applicationId);
  }

  healthOf(applicationId: string): AppHealth {
    return this.apps.get(applicationId)?.currentHealth ?? 'UNKNOWN';
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    for (const s of this.apps.values()) this.schedule(s);
  }

  stop(): void {
    this.started = false;
    for (const s of this.apps.values()) this.unschedule(s);
  }

  /** Probe one app now (health + extra endpoints), record and emit the metric. */
  async probeOnce(applicationId: string): Promise<MetricEvent | null> {
    const state = this.apps.get(applicationId);
    if (!state) return null;
    if (state.running) return null; // never overlap probes for the same app
    state.running = true;
    try {
      const { app } = state;
      const headers = app.authHeader ? { [app.authHeader.name]: app.authHeader.value } : undefined;
      const req = (path: string): HttpProbeRequest => ({
        url: joinUrl(app.baseUrl, path),
        timeoutMs: this.probeTimeoutMs,
        ...(headers ? { headers } : {}),
      });
      const safeProbe = async (path: string): Promise<HttpProbeResult> => {
        const t0 = this.clock.now();
        try {
          return await this.deps.probe.probe(req(path));
        } catch (err) {
          return {
            statusCode: null,
            durationMs: Math.max(0, this.clock.now() - t0),
            error: err instanceof Error ? err.message : 'probe failed',
          };
        }
      };
      const [health, ...endpoints] = await Promise.all([
        safeProbe(app.healthEndpoint),
        ...app.endpoints.map((p) => safeProbe(p)),
      ]);
      const metric = buildMetric(app, health!, endpoints, this.clock.now(), this.latencyDegradedMs);
      await this.accept(metric);
      return metric;
    } catch (err) {
      this.listener.onError?.(applicationId, err);
      return null;
    } finally {
      state.running = false;
    }
  }

  /**
   * Push path (POST /api/monitoring/events). The caller authenticates the ingest token and passes
   * the authenticated application id; entries for any other application are rejected.
   */
  async ingest(raw: unknown, authenticatedApplicationId: string): Promise<IngestResult> {
    const parsed = ingestBatchSchema.safeParse(raw);
    if (!parsed.success) {
      return {
        acceptedMetrics: 0,
        acceptedLogs: 0,
        rejected: 0,
        errors: parsed.error.issues.slice(0, 20).map((i) => `${i.path.join('.')}: ${i.message}`),
      };
    }
    const errors: string[] = [];
    const metrics = parsed.data.metrics.filter((m) => m.applicationId === authenticatedApplicationId);
    const logs = parsed.data.logs.filter((l) => l.applicationId === authenticatedApplicationId);
    const rejected =
      parsed.data.metrics.length - metrics.length + (parsed.data.logs.length - logs.length);
    if (rejected > 0) errors.push(`${rejected} entries reference another application`);
    for (const m of metrics) await this.accept(m);
    if (logs.length > 0) await this.acceptLogs(logs);
    return { acceptedMetrics: metrics.length, acceptedLogs: logs.length, rejected, errors };
  }

  /** Logs collected on the pull path (e.g. ShopNest /control/logs) enter here too. */
  async acceptLogs(logs: LogEvent[]): Promise<void> {
    await this.deps.logs?.recordLogs(logs);
    this.listener.onLogs?.(logs);
  }

  private async accept(metric: MetricEvent): Promise<void> {
    await this.deps.metrics.recordMetric(metric);
    this.listener.onMetric?.(metric);
    if (this.throttle.allow(metric.applicationId)) this.listener.onMetricBroadcast?.(metric);
    this.trackHealth(metric);
  }

  private trackHealth(metric: MetricEvent): void {
    const state = this.apps.get(metric.applicationId);
    const to = metricStatusToHealth(metric.status);
    if (!state) return;
    state.currentHealth = to;
    if (to === state.emittedHealth) return;
    // Throttled: if suppressed, emittedHealth stays stale so the next sample re-emits.
    if (!this.healthThrottle.allow(metric.applicationId)) return;
    const change: HealthChange = {
      applicationId: metric.applicationId,
      name: state.app.name,
      from: state.emittedHealth,
      to,
      at: metric.timestamp,
    };
    state.emittedHealth = to;
    this.listener.onHealthChanged?.(change);
  }

  private schedule(state: AppState): void {
    if (state.handle) return;
    const id = state.app.id;
    state.handle = this.timers.setInterval(() => {
      void this.probeOnce(id);
    }, intervalFor(state.app));
  }

  private unschedule(state: AppState): void {
    if (state.handle) this.timers.clearInterval(state.handle);
    state.handle = null;
  }
}

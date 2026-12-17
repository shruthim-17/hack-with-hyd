import { INGEST_TOKEN_HEADER, ingestBatchSchema, type MetricEvent } from '@phoenix/shared';
import type { AgentConfig } from './config';
import { HostSampler } from './sampler';

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{ status: number; ok: boolean }>;

export interface AgentLogger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

export interface AgentDeps {
  config: AgentConfig;
  fetch: FetchLike;
  sampler?: Pick<HostSampler, 'sample'>;
  logger?: AgentLogger;
  now?: () => number;
  random?: () => number;
}

const MAX_BUFFER = 500;
const REQUEST_TIMEOUT_MS = 10_000;

/**
 * Samples host CPU/memory and pushes ingest batches to Phoenix
 * (`POST /api/monitoring/events`, ingest-token header). Failed sends are buffered (bounded)
 * and retried with exponential backoff + jitter.
 */
export class MonitoringAgent {
  private buffer: MetricEvent[] = [];
  private failures = 0;
  private nextAttemptAt = 0;
  private timer: NodeJS.Timeout | null = null;
  private readonly sampler: Pick<HostSampler, 'sample'>;
  private readonly now: () => number;
  private readonly random: () => number;

  constructor(private readonly deps: AgentDeps) {
    this.sampler = deps.sampler ?? new HostSampler();
    this.now = deps.now ?? Date.now;
    this.random = deps.random ?? Math.random;
  }

  get pending(): number {
    return this.buffer.length;
  }

  get consecutiveFailures(): number {
    return this.failures;
  }

  /** Backoff after `failures` consecutive failures: min(max, interval·2^(n-1)) ± 20% jitter. */
  backoffMs(failures = this.failures): number {
    if (failures <= 0) return 0;
    const { INTERVAL_MS, MAX_BACKOFF_MS } = this.deps.config;
    const base = Math.min(MAX_BACKOFF_MS, INTERVAL_MS * 2 ** (failures - 1));
    return Math.round(base * (0.8 + this.random() * 0.4));
  }

  collect(): MetricEvent {
    const { cpuUsage, memoryUsage } = this.sampler.sample();
    const status: MetricEvent['status'] = cpuUsage > 85 || memoryUsage > 90 ? 'degraded' : 'healthy';
    const metric: MetricEvent = {
      service: this.deps.config.SERVICE_NAME,
      applicationId: this.deps.config.APPLICATION_ID,
      responseTime: null,
      errorRate: null,
      cpuUsage,
      memoryUsage,
      status,
      timestamp: new Date(this.now()).toISOString(),
    };
    this.buffer.push(metric);
    if (this.buffer.length > MAX_BUFFER) this.buffer.splice(0, this.buffer.length - MAX_BUFFER);
    return metric;
  }

  /** Send buffered metrics if not in backoff. Returns true when the buffer was delivered. */
  async flush(): Promise<boolean> {
    if (this.buffer.length === 0) return true;
    if (this.now() < this.nextAttemptAt) return false;
    const batch = ingestBatchSchema.parse({ metrics: this.buffer, logs: [] });
    const url = `${this.deps.config.PHOENIX_URL.replace(/\/+$/, '')}/api/monitoring/events`;
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    t.unref?.();
    try {
      const res = await this.deps.fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [INGEST_TOKEN_HEADER]: this.deps.config.PHOENIX_INGEST_TOKEN,
        },
        body: JSON.stringify(batch),
        signal: controller.signal,
      });
      if (res.ok) {
        const sent = batch.metrics.length;
        this.buffer.splice(0, sent);
        this.failures = 0;
        this.nextAttemptAt = 0;
        this.deps.logger?.info({ sent }, 'metrics delivered');
        return true;
      }
      // 4xx other than 429 will not succeed on retry: drop the batch to avoid a poison loop.
      if (res.status >= 400 && res.status < 500 && res.status !== 429) {
        this.deps.logger?.warn({ status: res.status, dropped: batch.metrics.length }, 'ingest rejected; batch dropped');
        this.buffer.splice(0, batch.metrics.length);
        this.registerFailure();
        return false;
      }
      this.registerFailure();
      this.deps.logger?.warn({ status: res.status, retryInMs: this.nextAttemptAt - this.now() }, 'ingest failed; backing off');
      return false;
    } catch (err) {
      this.registerFailure();
      this.deps.logger?.warn(
        { err: err instanceof Error ? err.message : 'unknown', retryInMs: this.nextAttemptAt - this.now() },
        'ingest request error; backing off',
      );
      return false;
    } finally {
      clearTimeout(t);
    }
  }

  async tick(): Promise<void> {
    this.collect();
    await this.flush();
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), this.deps.config.INTERVAL_MS);
    void this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private registerFailure(): void {
    this.failures += 1;
    this.nextAttemptAt = this.now() + this.backoffMs();
  }
}

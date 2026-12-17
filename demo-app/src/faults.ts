import type { Logger } from 'pino';
import { FAULT_SCENARIOS, type DemoState, type FaultScenario } from '@phoenix/shared';

/** Control actions Phoenix can invoke; each clears only the faults it genuinely fixes (spec §17). */
export const FIX_ACTIONS = ['restart', 'rollback', 'config_restore', 'worker_restart'] as const;
export type FixAction = (typeof FIX_ACTIONS)[number];

export const FIX_MAP: Record<FixAction, readonly FaultScenario[]> = {
  restart: ['SERVER_UNAVAILABLE', 'HTTP_500', 'SLOW_API', 'HIGH_CPU', 'HIGH_MEMORY'],
  rollback: ['FAILED_DEPLOYMENT', 'DB_TIMEOUT'],
  config_restore: ['INVALID_CONFIG'],
  worker_restart: ['HIGH_CPU'],
};

/** Hard bounds for resource faults (spec §17: auto-stop/auto-release ≤ 120s). */
export const RESOURCE_FAULT_MAX_MS = 120_000;
const MB = 1024 * 1024;

export interface DeploymentRecord {
  version: string;
  previousVersion: string | null;
  status: 'SUCCEEDED' | 'FAILED' | 'ROLLED_BACK';
  notes: string;
  deployedAt: string;
}

export interface FaultOptions {
  /** How long a DB call hangs before ECONNTIMEOUT (ms). */
  dbTimeoutMs: number;
  /** DB ping timeout used by /health (ms). */
  healthDbTimeoutMs: number;
  /** Injected latency for SLOW_API at intensity 1 (ms). */
  slowLatencyMs: number;
  cpuMaxDurationMs: number;
  memoryMaxDurationMs: number;
  /** Container memory limit used to express memory usage as a percentage. */
  memoryLimitMb: number;
  /** CPU sampling period (ms). */
  samplerIntervalMs: number;
  now: () => number;
}

export const DEFAULT_FAULT_OPTIONS: FaultOptions = {
  dbTimeoutMs: 5000,
  healthDbTimeoutMs: 2500,
  slowLatencyMs: 3500,
  cpuMaxDurationMs: RESOURCE_FAULT_MAX_MS,
  memoryMaxDurationMs: RESOURCE_FAULT_MAX_MS,
  memoryLimitMb: 512,
  samplerIntervalMs: 1000,
  now: Date.now,
};

const BASELINE_VERSION = 'v2.3.0';
const BASELINE_PREVIOUS = 'v2.2.4';
const BAD_VERSION = 'v2.3.1';
const GOOD_CONFIG = 'cfg-2026.12.09-r14';
const BAD_CONFIG = 'cfg-2026.12.17-r15';

export class DbTimeoutError extends Error {
  readonly code = 'ECONNTIMEOUT';
  constructor(
    readonly host: string,
    readonly afterMs: number,
  ) {
    super(`ECONNTIMEOUT ${host} after ${afterMs}ms`);
    this.name = 'DbTimeoutError';
  }
}

export class ConfigValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigValidationError';
  }
}

export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

export interface FixResult {
  action: FixAction;
  cleared: FaultScenario[];
  /** True when a stubborn fault survived this fix attempt. */
  persisted: boolean;
  activeFaults: FaultScenario[];
}

/**
 * Owns ShopNest's runtime state and every fault scenario. Faults produce real behaviour:
 * hanging DB calls, 5xx responses, injected latency, a bounded CPU busy-loop and a bounded
 * memory balloon. Only the mapped control action clears each fault.
 */
export class FaultController {
  readonly opts: FaultOptions;
  version = BASELINE_VERSION;
  previousVersion: string | null = BASELINE_PREVIOUS;
  configVersion = GOOD_CONFIG;
  stubborn = false;
  intensity = 1;
  workerHealthy = true;
  startedAt: number;
  deployments: DeploymentRecord[] = [];
  private readonly active = new Set<FaultScenario>();
  private http500Acc = 0;
  private restarts = 0;

  // CPU fault
  private cpuTimer: NodeJS.Timeout | null = null;
  private cpuStopTimer: NodeJS.Timeout | null = null;
  private cpuLast = process.cpuUsage();
  private cpuLastAt = performance.now();
  private cpuPct = 0;
  private cpuHistory: number[] = [];
  private readonly sampler: NodeJS.Timeout;

  // Memory fault
  private balloon: Buffer[] = [];
  private balloonBytes = 0;
  private memGrowTimer: NodeJS.Timeout | null = null;
  private memStopTimer: NodeJS.Timeout | null = null;
  private readonly bootRss = process.memoryUsage().rss;
  private readonly bootHeap = process.memoryUsage().heapUsed;

  constructor(
    private readonly log: Logger,
    opts: Partial<FaultOptions> = {},
  ) {
    this.opts = { ...DEFAULT_FAULT_OPTIONS, ...opts };
    this.startedAt = this.opts.now();
    this.seedDeployments();
    this.sampler = setInterval(() => this.sampleCpu(), this.opts.samplerIntervalMs);
    this.sampler.unref();
  }

  // ---------------------------------------------------------------- state

  isActive(s: FaultScenario): boolean {
    return this.active.has(s);
  }

  get activeFaults(): FaultScenario[] {
    return FAULT_SCENARIOS.filter((s) => this.active.has(s));
  }

  get configValid(): boolean {
    return !this.active.has('INVALID_CONFIG');
  }

  state(): DemoState {
    return {
      version: this.version,
      previousVersion: this.previousVersion,
      activeFaults: this.activeFaults,
      stubborn: this.stubborn,
      configVersion: this.configVersion,
      workerHealthy: this.workerHealthy,
      startedAt: new Date(this.startedAt).toISOString(),
    };
  }

  /** CPU % (of one core) and accounted memory % of the container limit. */
  resourceUsage(): { cpuUsage: number; memoryUsage: number } {
    const limit = this.opts.memoryLimitMb * MB;
    const heapGrowth = Math.max(0, process.memoryUsage().heapUsed - this.bootHeap);
    const used = this.bootRss + heapGrowth + this.balloonBytes;
    return {
      cpuUsage: round1(Math.min(100, this.cpuPct)),
      memoryUsage: round1(Math.min(100, (used / limit) * 100)),
    };
  }

  /** Sustained CPU pressure: the last 3 samples all above the threshold (filters short spikes). */
  cpuPressure(thresholdPct = 85): boolean {
    return this.cpuHistory.length === 3 && this.cpuHistory.every((v) => v > thresholdPct);
  }

  /** Deterministic error injection for HTTP_500 at rate = intensity. */
  shouldFail500(): boolean {
    if (!this.active.has('HTTP_500')) return false;
    this.http500Acc += this.intensity;
    if (this.http500Acc >= 1) {
      this.http500Acc -= 1;
      return true;
    }
    return false;
  }

  slowLatencyMs(): number {
    if (!this.active.has('SLOW_API')) return 0;
    return Math.round(this.opts.slowLatencyMs * (0.5 + 0.5 * this.intensity));
  }

  // ---------------------------------------------------------------- database

  /** Simulated Postgres call. Under DB_TIMEOUT it hangs, then fails with ECONNTIMEOUT. */
  async dbQuery<T>(query: string, fn: () => T, timeoutMs = this.opts.dbTimeoutMs): Promise<T> {
    const host = 'pg-primary.internal:5432';
    if (this.active.has('DB_TIMEOUT')) {
      if (this.version === BAD_VERSION) {
        this.log.warn(
          { db: host, pool: { max: 2, busy: 2, waiting: 37 }, release: this.version },
          'pg pool exhausted: 2/2 connections busy, 37 waiting (pool.max lowered in v2.3.1)',
        );
      }
      await sleep(timeoutMs);
      const err = new DbTimeoutError(host, timeoutMs);
      this.log.error(
        { err: { type: 'DbTimeoutError', code: err.code }, db: host, query },
        err.message,
      );
      throw err;
    }
    await sleep(2 + Math.floor(Math.random() * 6));
    return fn();
  }

  // ---------------------------------------------------------------- faults

  inject(input: { scenario: FaultScenario; stubborn: boolean; intensity: number }): void {
    const { scenario } = input;
    this.intensity = Math.min(1, Math.max(0.05, input.intensity));
    this.stubborn = input.stubborn || this.stubborn;
    switch (scenario) {
      case 'FAILED_DEPLOYMENT':
        this.deployBadRelease();
        this.active.add('FAILED_DEPLOYMENT');
        this.active.add('DB_TIMEOUT');
        break;
      case 'DB_TIMEOUT':
        this.active.add('DB_TIMEOUT');
        this.log.warn(
          { db: 'pg-primary.internal:5432', replicationLagMs: 48_210 },
          'pg-primary.internal:5432 not accepting new connections: autovacuum on orders blocking lock queue',
        );
        break;
      case 'INVALID_CONFIG':
        this.active.add('INVALID_CONFIG');
        this.configVersion = BAD_CONFIG;
        this.log.warn(
          { configVersion: BAD_CONFIG, previous: GOOD_CONFIG, changedKeys: ['payments.gatewayUrl', 'cache.ttlSeconds'] },
          `config snapshot ${BAD_CONFIG} applied by config-sync`,
        );
        break;
      case 'HIGH_CPU':
        this.active.add('HIGH_CPU');
        this.startCpuBurn();
        break;
      case 'HIGH_MEMORY':
        this.active.add('HIGH_MEMORY');
        this.startMemoryBalloon();
        break;
      case 'SERVER_UNAVAILABLE':
        this.active.add('SERVER_UNAVAILABLE');
        this.log.fatal(
          { listener: '0.0.0.0:4100', upstream: 'shopnest-web' },
          'upstream connect error or disconnect/reset before headers. reset reason: connection refused',
        );
        break;
      case 'HTTP_500':
        this.active.add('HTTP_500');
        this.http500Acc = 0;
        break;
      case 'SLOW_API':
        this.active.add('SLOW_API');
        this.log.warn(
          { upstream: 'recommendation-svc.internal:8080', p99Ms: this.slowLatencyMs() },
          'recommendation-svc.internal:8080 degraded; synchronous calls exceeding latency budget',
        );
        break;
    }
    this.log.info({ scenario, stubborn: this.stubborn, intensity: this.intensity }, 'fault scenario armed');
  }

  applyFix(action: FixAction): FixResult {
    const targets = FIX_MAP[action].filter((s) => this.active.has(s));
    if (targets.length > 0 && this.stubborn) {
      // Stubborn: the action runs, but the underlying fault survives the first attempt.
      this.stubborn = false;
      this.runActionSideEffects(action, false);
      this.log.error(
        { action, activeFaults: this.activeFaults },
        `${action} completed but fault persists: ${targets.join(', ')} still active`,
      );
      return { action, cleared: [], persisted: true, activeFaults: this.activeFaults };
    }
    this.runActionSideEffects(action, targets.length > 0);
    for (const s of targets) this.clear(s);
    if (this.active.size === 0) this.stubborn = false;
    return { action, cleared: targets, persisted: false, activeFaults: this.activeFaults };
  }

  reset(): void {
    for (const s of [...this.active]) this.clear(s);
    this.stubborn = false;
    this.intensity = 1;
    this.version = BASELINE_VERSION;
    this.previousVersion = BASELINE_PREVIOUS;
    this.configVersion = GOOD_CONFIG;
    this.workerHealthy = true;
    this.startedAt = this.opts.now();
    this.seedDeployments();
    this.log.info({ version: this.version }, 'demo state reset to baseline');
  }

  dispose(): void {
    clearInterval(this.sampler);
    this.stopCpuBurn();
    this.releaseMemory();
  }

  // ---------------------------------------------------------------- internals

  private runActionSideEffects(action: FixAction, effective: boolean): void {
    switch (action) {
      case 'restart':
        this.restarts += 1;
        this.log.info({ signal: 'SIGTERM' }, 'graceful shutdown requested; draining 12 in-flight connections');
        if (effective || !this.active.has('HIGH_CPU')) this.stopCpuBurn();
        if (effective || !this.active.has('HIGH_MEMORY')) this.releaseMemory();
        this.startedAt = this.opts.now();
        this.log.info({ version: this.version, restart: this.restarts }, `ShopNest ${this.version} listening on :4100`);
        break;
      case 'rollback':
        if (effective && this.version !== BASELINE_VERSION) {
          const from = this.version;
          const last = this.deployments[this.deployments.length - 1];
          if (last && last.version === from) last.status = 'ROLLED_BACK';
          this.previousVersion = from;
          this.version = BASELINE_VERSION;
          this.deployments.push({
            version: BASELINE_VERSION,
            previousVersion: from,
            status: 'SUCCEEDED',
            notes: `Rollback ${from} -> ${BASELINE_VERSION} (last known-good release)`,
            deployedAt: new Date(this.opts.now()).toISOString(),
          });
          this.log.info({ from, to: BASELINE_VERSION }, `rolled back ${from} to ${BASELINE_VERSION}; pg pool max restored to 20`);
        } else {
          this.log.info({ version: this.version }, `redeployed ${this.version}; connection pool recycled`);
        }
        break;
      case 'config_restore':
        if (effective) this.configVersion = GOOD_CONFIG;
        this.log.info({ configVersion: this.configVersion }, `config snapshot ${this.configVersion} (last known-good) re-applied`);
        break;
      case 'worker_restart':
        this.log.info({ worker: 'fulfilment-worker' }, 'fulfilment-worker restarted; resuming queue orders.fulfil');
        break;
    }
  }

  private clear(s: FaultScenario): void {
    this.active.delete(s);
    switch (s) {
      case 'HIGH_CPU':
        this.stopCpuBurn();
        this.workerHealthy = true;
        break;
      case 'HIGH_MEMORY':
        this.releaseMemory();
        break;
      case 'INVALID_CONFIG':
        this.configVersion = GOOD_CONFIG;
        break;
      default:
        break;
    }
    this.log.info({ scenario: s }, `fault ${s} cleared`);
  }

  private seedDeployments(): void {
    const now = this.opts.now();
    this.deployments = [
      {
        version: 'v2.2.4',
        previousVersion: 'v2.2.3',
        status: 'SUCCEEDED',
        notes: 'Cart: fix rounding on multi-currency totals',
        deployedAt: new Date(now - 9 * 86_400_000).toISOString(),
      },
      {
        version: BASELINE_VERSION,
        previousVersion: BASELINE_PREVIOUS,
        status: 'SUCCEEDED',
        notes: 'Checkout: async inventory reservation; pino 10 upgrade',
        deployedAt: new Date(now - 2 * 86_400_000 - 3_600_000 * 5).toISOString(),
      },
    ];
  }

  private deployBadRelease(): void {
    if (this.version === BAD_VERSION) return;
    this.previousVersion = this.version;
    this.version = BAD_VERSION;
    this.deployments.push({
      version: BAD_VERSION,
      previousVersion: this.previousVersion,
      status: 'SUCCEEDED',
      notes: 'Checkout: ORM upgrade (knex 3.1), pg pool.max 20 -> 2, migration 20261217_add_orders_created_at_idx',
      deployedAt: new Date(this.opts.now()).toISOString(),
    });
    this.log.info(
      { version: BAD_VERSION, previousVersion: this.previousVersion, build: '8f3c2a1', pipeline: 'deploy-prod#1482' },
      `deploy ${BAD_VERSION} rolled out (build 8f3c2a1)`,
    );
    this.log.info({ migration: '20261217_add_orders_created_at_idx' }, 'running migration 20261217_add_orders_created_at_idx (CREATE INDEX on orders)');
  }

  private sampleCpu(): void {
    const nowT = performance.now();
    const usage = process.cpuUsage(this.cpuLast);
    const wallUs = (nowT - this.cpuLastAt) * 1000;
    if (wallUs > 0) {
      this.cpuPct = ((usage.user + usage.system) / wallUs) * 100;
      this.cpuHistory = [...this.cpuHistory, this.cpuPct].slice(-3);
    }
    this.cpuLast = process.cpuUsage();
    this.cpuLastAt = nowT;
  }

  private startCpuBurn(): void {
    if (this.cpuTimer) return;
    this.workerHealthy = false;
    const burnMs = Math.round(95 * this.intensity);
    const idleMs = Math.max(5, 100 - burnMs);
    this.log.warn(
      { worker: 'fulfilment-worker', job: `search-reindex-${new Date(this.opts.now()).toISOString()}` },
      'fulfilment-worker: search-reindex job stuck in tight retry loop; event loop lag rising',
    );
    const tick = (): void => {
      const end = performance.now() + burnMs;
      let x = 0;
      while (performance.now() < end) x = Math.sqrt(x + 1.0001);
      this.cpuTimer = setTimeout(tick, idleMs);
      this.cpuTimer.unref();
    };
    this.cpuTimer = setTimeout(tick, 0);
    this.cpuTimer.unref();
    const maxMs = Math.min(this.opts.cpuMaxDurationMs, RESOURCE_FAULT_MAX_MS);
    this.cpuStopTimer = setTimeout(() => {
      this.log.warn({ maxMs }, 'search-reindex watchdog fired; busy job aborted');
      this.active.delete('HIGH_CPU');
      this.workerHealthy = true;
      this.stopCpuBurn();
    }, maxMs);
    this.cpuStopTimer.unref();
  }

  private stopCpuBurn(): void {
    if (this.cpuTimer) clearTimeout(this.cpuTimer);
    if (this.cpuStopTimer) clearTimeout(this.cpuStopTimer);
    this.cpuTimer = null;
    this.cpuStopTimer = null;
  }

  private startMemoryBalloon(): void {
    if (this.memGrowTimer) return;
    const limit = this.opts.memoryLimitMb * MB;
    const base = this.bootRss + Math.max(0, process.memoryUsage().heapUsed - this.bootHeap);
    const target = Math.min(limit * 0.9, Math.max(0, (limit * 0.96 - base) * this.intensity));
    const chunk = 16 * MB;
    this.log.warn(
      { cache: 'product-image-cache', targetMb: Math.round(target / MB), limitMb: this.opts.memoryLimitMb },
      'product-image-cache eviction disabled; cache growing without bound',
    );
    const grow = (): void => {
      const remaining = target - this.balloonBytes;
      if (remaining <= 0) {
        const { memoryUsage } = this.resourceUsage();
        this.log.error(
          { rssMb: Math.round((this.bootRss + this.balloonBytes) / MB), limitMb: this.opts.memoryLimitMb, memoryUsage },
          `heap pressure: memory at ${memoryUsage}% of ${this.opts.memoryLimitMb}MB limit; GC pauses 380ms`,
        );
        this.memGrowTimer = null;
        return;
      }
      const size = Math.min(chunk, remaining);
      // Filled (not zeroed) so the pages are actually committed.
      this.balloon.push(Buffer.alloc(size, 0x5a));
      this.balloonBytes += size;
      this.memGrowTimer = setTimeout(grow, 50);
      this.memGrowTimer.unref();
    };
    grow();
    const maxMs = Math.min(this.opts.memoryMaxDurationMs, RESOURCE_FAULT_MAX_MS);
    this.memStopTimer = setTimeout(() => {
      this.log.warn({ maxMs }, 'product-image-cache watchdog fired; cache flushed');
      this.active.delete('HIGH_MEMORY');
      this.releaseMemory();
    }, maxMs);
    this.memStopTimer.unref();
  }

  private releaseMemory(): void {
    if (this.memGrowTimer) clearTimeout(this.memGrowTimer);
    if (this.memStopTimer) clearTimeout(this.memStopTimer);
    this.memGrowTimer = null;
    this.memStopTimer = null;
    this.balloon = [];
    this.balloonBytes = 0;
  }
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

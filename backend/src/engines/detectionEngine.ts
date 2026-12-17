import { createHash } from 'node:crypto';
import {
  DEFAULTS,
  failureDetectedSchema,
  type Category,
  type DetectionRules,
  type FailureDetected,
  type LogEvent,
  type MetricEvent,
  type Severity,
} from '@phoenix/shared';

/**
 * Failure detection engine (spec §7). Pure and dependency-injected:
 * rules come from a provider (SystemConfiguration), open-incident dedup and cooldown come from a
 * `DetectionRepo`, time from a `Clock`. Emits `FailureDetected` (failureDetectedSchema).
 */

// ------------------------------------------------------------------ injected interfaces

export interface RecentDeployment {
  version: string;
  previousVersion: string | null;
  deployedAt: string;
  id?: string;
}
export interface DetectionRepo {
  /** Open (not RESOLVED/CLOSED) incident with this fingerprint, if any. */
  findOpenIncidentByFingerprint(fingerprint: string): Promise<{ id: string } | null>;
  /** When the last incident with this fingerprint was resolved (for cooldown). */
  lastResolvedAt(fingerprint: string): Promise<Date | null>;
  /** Most recent deployment for the app at or after `since`. */
  findRecentDeployment(applicationId: string, since: Date): Promise<RecentDeployment | null>;
  /** Attach new evidence to an existing open incident (dedup path). */
  attachEvidence(incidentId: string, failure: FailureDetected): Promise<void>;
}
export interface Clock {
  now(): number;
}

export type DetectionOutcome =
  | { kind: 'none' }
  | { kind: 'new'; failure: FailureDetected }
  | { kind: 'attached'; incidentId: string; failure: FailureDetected }
  | { kind: 'suppressed'; reason: 'cooldown' | 'pending'; failure: FailureDetected };

export interface DetectionEngineDeps {
  repo: DetectionRepo;
  rules: () => DetectionRules;
  clock?: Clock;
  /** Deploys within this window before the failure are correlated (default 15 min). */
  deployCorrelationWindowMs?: number;
  ewmaAlpha?: number;
  ewmaK?: number;
  /** Minimum samples before EWMA anomalies count. */
  ewmaWarmup?: number;
}

export const defaultDetectionRules = (demoMode: boolean): DetectionRules => {
  const d = DEFAULTS.detection;
  return {
    errorRatePct: d.errorRatePct,
    latencyMs: d.latencyMs,
    cpuPct: d.cpuPct,
    memoryPct: d.memoryPct,
    repeatedExceptions: d.repeatedExceptions,
    exceptionWindowMs: d.exceptionWindowMs,
    breachesK: d.breachesK,
    windowN: d.windowN,
    cooldownMs: demoMode ? d.cooldownMs.demo : d.cooldownMs.default,
  };
};

// ------------------------------------------------------------------ pure helpers

export const RULE_IDS = {
  errorRate: 'error_rate',
  latency: 'latency',
  cpu: 'cpu',
  memory: 'memory',
  unavailable: 'health_unavailable',
  repeatedExceptions: 'repeated_exceptions',
  frequencySpike: 'failure_frequency_spike',
  anomaly: (metric: string) => `anomaly_${metric}`,
} as const;

/** Strip volatile parts (numbers, ids, hex, quotes) so the same failure gives the same signature. */
export function normaliseSignature(message: string): string {
  return message
    .toLowerCase()
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, '<uuid>')
    .replace(/\b0x[0-9a-f]+\b/g, '<hex>')
    .replace(/\b[0-9a-f]{12,}\b/g, '<hex>')
    .replace(/\b\d{4}-\d{2}-\d{2}t[\d:.]+z?\b/g, '<ts>')
    .replace(/\d+(\.\d+)?/g, '<n>')
    .replace(/"[^"]*"|'[^']*'/g, '<str>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

export function fingerprintOf(applicationId: string, category: string, signature: string): string {
  return createHash('sha256').update(`${applicationId}${category}${signature}`).digest('hex');
}

const LOG_CATEGORY_PATTERNS: Array<[Category, RegExp]> = [
  ['DATABASE', /econntimeout|etimedout.*(5432|3306|27017)|pg pool|connection pool|database|deadlock|pg-primary|sqlstate|mongo(server)?(network)?error/i],
  ['CONFIGURATION', /configvalidationerror|invalid config|config snapshot|missing required (env|config)/i],
  ['MEMORY', /heap pressure|out of memory|enomem|heap out of memory|oomkilled/i],
  ['WORKER', /worker.*(stuck|stalled|crash)|queue .* (stalled|backlog)/i],
];

export function categoryFromLogs(logs: Pick<LogEvent, 'message'>[]): { category: Category; message: string } | null {
  const counts = new Map<Category, Map<string, number>>();
  for (const l of logs) {
    for (const [cat, re] of LOG_CATEGORY_PATTERNS) {
      if (re.test(l.message)) {
        const sig = normaliseSignature(l.message);
        const m = counts.get(cat) ?? new Map<string, number>();
        m.set(sig, (m.get(sig) ?? 0) + 1);
        counts.set(cat, m);
        break;
      }
    }
  }
  for (const [cat] of LOG_CATEGORY_PATTERNS) {
    const m = counts.get(cat);
    if (!m) continue;
    // Prefer the error-code style signature (stable across runs), else the most frequent.
    const sorted = [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const coded = sorted.find(([s]) => /^(e[a-z]+|[a-z]+error)\b/.test(s));
    return { category: cat, message: (coded ?? sorted[0]!)[0] };
  }
  return null;
}

export function categoryFromRules(ruleIds: string[]): Category {
  const has = (r: string) => ruleIds.includes(r);
  if (has(RULE_IDS.unavailable)) return 'AVAILABILITY';
  if (has(RULE_IDS.errorRate) || has(RULE_IDS.repeatedExceptions) || has(RULE_IDS.frequencySpike))
    return 'HTTP_ERRORS';
  if (has(RULE_IDS.latency) || has(RULE_IDS.anomaly('responseTime'))) return 'LATENCY';
  if (has(RULE_IDS.memory) || has(RULE_IDS.anomaly('memoryUsage'))) return 'MEMORY';
  if (has(RULE_IDS.cpu) || has(RULE_IDS.anomaly('cpuUsage'))) return 'CPU';
  if (has(RULE_IDS.anomaly('errorRate'))) return 'HTTP_ERRORS';
  return 'UNKNOWN';
}

export function severityFor(category: Category, ruleIds: string[], metric: MetricEvent | undefined): Severity {
  const unavailable = ruleIds.includes(RULE_IDS.unavailable);
  const errorRate = metric?.errorRate ?? 0;
  if (unavailable && errorRate >= 50) return 'P0';
  if (unavailable || errorRate >= 25 || category === 'DATABASE' || category === 'DEPLOYMENT') return 'P1';
  const onlyAnomalies = ruleIds.every((r) => r.startsWith('anomaly_'));
  if (onlyAnomalies) return 'P3';
  return 'P2';
}

/** EWMA mean/variance tracker (rolling mean ± k·σ). */
export class Ewma {
  mean = 0;
  variance = 0;
  count = 0;
  constructor(private readonly alpha: number) {}
  update(x: number): void {
    if (this.count === 0) {
      this.mean = x;
      this.variance = 0;
    } else {
      const diff = x - this.mean;
      const incr = this.alpha * diff;
      this.mean += incr;
      this.variance = (1 - this.alpha) * (this.variance + diff * incr);
    }
    this.count += 1;
  }
  get std(): number {
    return Math.sqrt(this.variance);
  }
}

/** Minimum absolute deviation before an EWMA anomaly counts (filters tiny-noise baselines). */
const ANOMALY_FLOOR: Record<'responseTime' | 'errorRate' | 'cpuUsage' | 'memoryUsage', number> = {
  responseTime: 500,
  errorRate: 5,
  cpuUsage: 15,
  memoryUsage: 10,
};

// ------------------------------------------------------------------ engine

interface AppDetectionState {
  name: string;
  /** Rolling breach windows per rule id (last N samples). */
  windows: Map<string, Array<{ breached: boolean; at: number }>>;
  ewma: Map<string, Ewma>;
  /** Recent error logs (bounded) for repeated-exception and category inference. */
  errorLogs: Array<{ at: number; message: string }>;
  /** Error-log counts in closed windows (baseline for frequency spikes). */
  bucketHistory: number[];
  bucketStart: number;
  bucketCount: number;
  lastMetric?: MetricEvent;
}

export class DetectionEngine {
  private readonly apps = new Map<string, AppDetectionState>();
  /** Fingerprints we emitted that the orchestrator may not have persisted yet. */
  private readonly pending = new Map<string, number>();
  private readonly clock: Clock;

  constructor(private readonly deps: DetectionEngineDeps) {
    this.clock = deps.clock ?? { now: () => Date.now() };
  }

  /** Evaluate a metric sample (K-of-N thresholds + EWMA anomalies). */
  async evaluateMetric(metric: MetricEvent): Promise<DetectionOutcome> {
    const rules = this.deps.rules();
    const st = this.state(metric.applicationId, metric.service);
    st.lastMetric = metric;
    const at = Date.parse(metric.timestamp) || this.clock.now();

    const checks: Array<[string, boolean]> = [
      [RULE_IDS.errorRate, (metric.errorRate ?? 0) > rules.errorRatePct],
      [RULE_IDS.latency, (metric.responseTime ?? 0) > rules.latencyMs],
      [RULE_IDS.cpu, (metric.cpuUsage ?? 0) > rules.cpuPct],
      [RULE_IDS.memory, (metric.memoryUsage ?? 0) > rules.memoryPct],
      [RULE_IDS.unavailable, metric.status === 'unhealthy'],
    ];
    for (const key of ['responseTime', 'errorRate', 'cpuUsage', 'memoryUsage'] as const) {
      const v = metric[key];
      if (v === null || v === undefined) continue;
      checks.push([RULE_IDS.anomaly(key), this.anomaly(st, key, v)]);
    }

    const tripped: string[] = [];
    for (const [rule, breached] of checks) {
      if (this.pushWindow(st, rule, breached, at, rules)) tripped.push(rule);
    }
    if (tripped.length === 0) return { kind: 'none' };
    // Anomalies alone only count if no threshold rule is tripping and they are sustained (K of N).
    return this.raise(metric.applicationId, tripped, at, rules);
  }

  /** Feed log lines (repeated exceptions in window, frequency spike, category evidence). */
  async ingestLogs(logs: LogEvent[]): Promise<DetectionOutcome[]> {
    const rules = this.deps.rules();
    const outcomes: DetectionOutcome[] = [];
    const byApp = new Map<string, LogEvent[]>();
    for (const l of logs) byApp.set(l.applicationId, [...(byApp.get(l.applicationId) ?? []), l]);
    for (const [appId, appLogs] of byApp) {
      const st = this.state(appId, appLogs[0]!.service);
      let latest = 0;
      for (const l of appLogs) {
        if (l.level !== 'error' && l.level !== 'fatal') continue;
        const at = Date.parse(l.timestamp) || this.clock.now();
        latest = Math.max(latest, at);
        st.errorLogs.push({ at, message: l.message });
        this.bucket(st, at, rules.exceptionWindowMs);
      }
      if (st.errorLogs.length > 500) st.errorLogs.splice(0, st.errorLogs.length - 500);
      if (latest === 0) continue;
      const tripped: string[] = [];
      const inWindow = st.errorLogs.filter((e) => e.at > latest - rules.exceptionWindowMs).length;
      if (inWindow >= rules.repeatedExceptions) tripped.push(RULE_IDS.repeatedExceptions);
      if (st.bucketHistory.length > 0) {
        const recent = st.bucketHistory.slice(-10);
        const baseline = recent.reduce((s, n) => s + n, 0) / recent.length;
        if (st.bucketCount >= Math.max(3, 3 * baseline) && st.bucketCount > baseline) {
          tripped.push(RULE_IDS.frequencySpike);
        }
      }
      if (tripped.length > 0) outcomes.push(await this.raise(appId, tripped, latest, rules));
    }
    return outcomes;
  }

  /** Forget per-app state (e.g. app deleted). */
  forget(applicationId: string): void {
    this.apps.delete(applicationId);
  }

  // ---------------------------------------------------------------- internals

  private state(applicationId: string, name: string): AppDetectionState {
    let st = this.apps.get(applicationId);
    if (!st) {
      st = {
        name,
        windows: new Map(),
        ewma: new Map(),
        errorLogs: [],
        bucketHistory: [],
        bucketStart: this.clock.now(),
        bucketCount: 0,
      };
      this.apps.set(applicationId, st);
    }
    return st;
  }

  /** Returns true when the rule is tripped (≥ K breaches in the last N samples). */
  private pushWindow(st: AppDetectionState, rule: string, breached: boolean, at: number, rules: DetectionRules): boolean {
    const n = Math.max(1, rules.windowN);
    const k = Math.min(Math.max(1, rules.breachesK), n);
    const w = [...(st.windows.get(rule) ?? []), { breached, at }].slice(-n);
    st.windows.set(rule, w);
    return breached && w.filter((x) => x.breached).length >= k;
  }

  /** Earliest breach still inside the rule's window. */
  private firstBreachAt(st: AppDetectionState, rule: string): number | undefined {
    return st.windows.get(rule)?.find((x) => x.breached)?.at;
  }

  private anomaly(st: AppDetectionState, key: keyof typeof ANOMALY_FLOOR, value: number): boolean {
    let e = st.ewma.get(key);
    if (!e) {
      e = new Ewma(this.deps.ewmaAlpha ?? DEFAULTS.detection.ewmaAlpha);
      st.ewma.set(key, e);
    }
    const warm = e.count >= (this.deps.ewmaWarmup ?? 5);
    const k = this.deps.ewmaK ?? DEFAULTS.detection.ewmaK;
    const deviation = value - e.mean;
    const isAnomaly = warm && deviation > ANOMALY_FLOOR[key] && deviation > k * e.std;
    // Anomalous samples are clamped so a spike cannot instantly inflate its own baseline.
    e.update(isAnomaly ? e.mean + Math.max(k * e.std, ANOMALY_FLOOR[key] / 2) : value);
    return isAnomaly;
  }

  private bucket(st: AppDetectionState, at: number, windowMs: number): void {
    while (at >= st.bucketStart + windowMs) {
      st.bucketHistory.push(st.bucketCount);
      if (st.bucketHistory.length > 30) st.bucketHistory.shift();
      st.bucketCount = 0;
      st.bucketStart += windowMs;
      // Skip long idle gaps quickly.
      if (at - st.bucketStart > windowMs * 30) st.bucketStart = at - (at % windowMs);
    }
    st.bucketCount += 1;
  }

  private async raise(applicationId: string, tripped: string[], at: number, rules: DetectionRules): Promise<DetectionOutcome> {
    const st = this.apps.get(applicationId)!;
    const now = this.clock.now();
    const correlationMs = this.deps.deployCorrelationWindowMs ?? 15 * 60_000;
    const failureStartedAt = Math.min(at, ...tripped.map((r) => this.firstBreachAt(st, r) ?? at));

    const windowLogs = st.errorLogs.filter((e) => e.at > at - rules.exceptionWindowMs);
    const fromLogs = categoryFromLogs(windowLogs);
    const deploy = await this.deps.repo.findRecentDeployment(
      applicationId,
      new Date(failureStartedAt - correlationMs),
    );

    let category: Category = fromLogs?.category ?? categoryFromRules(tripped);
    if (deploy && ['HTTP_ERRORS', 'AVAILABILITY', 'LATENCY', 'UNKNOWN'].includes(category)) category = 'DEPLOYMENT';
    const signature = fromLogs ? fromLogs.message : `metrics:${category.toLowerCase()}`;
    const fingerprint = fingerprintOf(applicationId, category, signature);

    const metric = st.lastMetric;
    const evidenceRefs: string[] = [];
    if (metric) {
      evidenceRefs.push(
        `metric:${metric.timestamp}:status=${metric.status},responseTime=${metric.responseTime ?? 'n/a'}ms,errorRate=${metric.errorRate ?? 'n/a'}%`,
      );
    }
    if (fromLogs) evidenceRefs.push(`log:${fromLogs.message}`);
    if (deploy) {
      evidenceRefs.push(
        `deployment:${deploy.version}${deploy.previousVersion ? ` (from ${deploy.previousVersion})` : ''}@${deploy.deployedAt}`,
      );
    }

    const severity = severityFor(category, tripped, metric);
    const title = titleFor(category, st.name, deploy?.version);
    const description = [
      `Rules tripped (${rules.breachesK} of ${rules.windowN}): ${tripped.join(', ')}.`,
      metric
        ? `Latest sample: status ${metric.status}, response ${metric.responseTime ?? 'n/a'}ms, error rate ${metric.errorRate ?? 'n/a'}%, CPU ${metric.cpuUsage ?? 'n/a'}%, memory ${metric.memoryUsage ?? 'n/a'}%.`
        : '',
      fromLogs ? `Dominant error signature: ${fromLogs.message}.` : '',
      deploy ? `Deployment ${deploy.version} at ${deploy.deployedAt} falls within the correlation window.` : '',
    ]
      .filter(Boolean)
      .join(' ');

    const failure = failureDetectedSchema.parse({
      applicationId,
      applicationName: st.name,
      category,
      severity,
      fingerprint,
      signature,
      title,
      description,
      ruleIds: tripped,
      evidenceRefs,
      failureStartedAt: new Date(failureStartedAt).toISOString(),
      detectedAt: new Date(now).toISOString(),
    });

    const open = await this.deps.repo.findOpenIncidentByFingerprint(fingerprint);
    if (open) {
      this.pending.delete(fingerprint);
      await this.deps.repo.attachEvidence(open.id, failure);
      return { kind: 'attached', incidentId: open.id, failure };
    }
    const resolvedAt = await this.deps.repo.lastResolvedAt(fingerprint);
    if (resolvedAt && now - resolvedAt.getTime() < rules.cooldownMs) {
      return { kind: 'suppressed', reason: 'cooldown', failure };
    }
    const pendingAt = this.pending.get(fingerprint);
    if (pendingAt !== undefined && now - pendingAt < Math.max(rules.cooldownMs, 30_000)) {
      return { kind: 'suppressed', reason: 'pending', failure };
    }
    this.pending.set(fingerprint, now);
    return { kind: 'new', failure };
  }
}

function titleFor(category: Category, app: string, version: string | undefined): string {
  const after = version ? ` after deploy ${version}` : '';
  switch (category) {
    case 'DATABASE':
      return `${app}: database timeouts${after}`;
    case 'DEPLOYMENT':
      return `${app}: failures following deploy ${version ?? ''}`.trim();
    case 'CONFIGURATION':
      return `${app}: invalid configuration`;
    case 'AVAILABILITY':
      return `${app}: service unavailable`;
    case 'HTTP_ERRORS':
      return `${app}: elevated HTTP 5xx error rate`;
    case 'LATENCY':
      return `${app}: high response latency`;
    case 'CPU':
      return `${app}: sustained high CPU`;
    case 'MEMORY':
      return `${app}: memory pressure`;
    case 'WORKER':
      return `${app}: background worker stalled`;
    default:
      return `${app}: anomalous behaviour detected`;
  }
}

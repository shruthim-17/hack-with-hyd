import {
  CATEGORIES,
  SEVERITIES,
  type ActionId,
  type Category,
  type InvestigationOutput,
  type MemoryMatch,
  type Severity,
} from '@phoenix/shared';
import { isSuspicious } from './redaction';
import type { InvestigationContext, InvestigationDeployment } from './types';

/**
 * Deterministic fallback engine (spec §8): weighted regex signatures per category, metric
 * patterns and deploy/config correlation. Produces the full investigation schema offline.
 */

interface Signature {
  re: RegExp;
  weight: number;
  label: string;
}

export const SIGNATURES: Record<Exclude<Category, 'UNKNOWN'>, Signature[]> = {
  DATABASE: [
    { re: /\b(ECONNREFUSED|ETIMEDOUT)\b.*\b(5432|3306|27017|6379)\b/i, weight: 3, label: 'database connection refused/timed out' },
    { re: /\b(db|database|mongo(db)?|postgres(ql)?|mysql|sequelize|prisma|mongoose)\b.*\b(timeout|timed out|refused|unreachable|unavailable)\b/i, weight: 3, label: 'database timeout' },
    { re: /\b(connection pool|pool) (exhausted|timeout|size)|too many (connections|clients)|acquire(Connection)? timeout/i, weight: 2.5, label: 'connection pool exhausted' },
    { re: /\bMongo(Server|Network)(Selection)?Error|MongoNetworkTimeoutError|server selection timed out/i, weight: 3, label: 'MongoDB server selection failure' },
    { re: /\b(deadlock|lock wait timeout|SequelizeConnection|query timeout|QueryFailedError)\b/i, weight: 2, label: 'query/lock failure' },
  ],
  DEPLOYMENT: [
    { re: /\b(deploy(ment)?|release|rollout)\b.*\b(failed|error|crash|aborted)\b/i, weight: 2.5, label: 'deployment failure' },
    { re: /\b(Cannot find module|MODULE_NOT_FOUND|ERR_MODULE_NOT_FOUND|SyntaxError: Unexpected token|ImagePullBackOff|ErrImagePull|CrashLoopBackOff)\b/i, weight: 3, label: 'broken build artifact' },
    { re: /\bmigration\b.*\b(failed|error)\b/i, weight: 2, label: 'migration failure' },
  ],
  CONFIGURATION: [
    { re: /\b(invalid|missing|malformed|unknown)\b.{0,40}\b(config(uration)?|env(ironment)? var(iable)?|setting|option|feature flag)\b/i, weight: 3, label: 'invalid configuration' },
    { re: /\b(config(uration)?|env)\b.{0,30}\b(validation|parse) (failed|error)/i, weight: 3, label: 'configuration validation failure' },
    { re: /\b[A-Z][A-Z0-9_]{3,} (is )?(not set|undefined|required|missing)\b/, weight: 2, label: 'required setting missing' },
  ],
  AVAILABILITY: [
    { re: /\b(ECONNREFUSED|ECONNRESET|EHOSTUNREACH|socket hang up|connect ECONNREFUSED)\b/i, weight: 1.5, label: 'connection refused' },
    { re: /\b(503|502|504)\b.*\b(service unavailable|bad gateway|gateway timeout)\b|\bservice unavailable\b|\bupstream (connect error|unavailable)\b/i, weight: 2.5, label: 'service unavailable' },
    { re: /\b(process exited|SIGKILL|SIGTERM received|server (stopped|down)|health ?check failed|liveness probe failed)\b/i, weight: 2.5, label: 'process down / health check failing' },
  ],
  HTTP_ERRORS: [
    { re: /\b(500|Internal Server Error)\b/i, weight: 1.5, label: 'HTTP 500 responses' },
    { re: /\b(TypeError|ReferenceError|RangeError|UnhandledPromiseRejection|unhandled (rejection|exception))\b/, weight: 2, label: 'unhandled application exception' },
    { re: /\bstatus(Code)?[=: ]+5\d\d\b/i, weight: 1.5, label: '5xx status' },
  ],
  LATENCY: [
    { re: /\b(slow (query|request|response)|request took \d{4,}ms|latency (spike|high)|p9[59] (latency )?(above|exceeded))\b/i, weight: 2.5, label: 'slow responses' },
    { re: /\b(ETIMEDOUT|request timeout|timed out after \d+ ?ms)\b/i, weight: 1, label: 'request timeouts' },
  ],
  CPU: [
    { re: /\b(cpu (usage|load|throttl\w*)|event loop (lag|blocked|delay)|high cpu)\b/i, weight: 2.5, label: 'CPU saturation / event-loop lag' },
  ],
  MEMORY: [
    { re: /\b(heap out of memory|JavaScript heap|OOMKilled|out of memory|ENOMEM|memory leak|allocation failed)\b/i, weight: 3, label: 'out of memory' },
    { re: /\b(gc pause|heap (usage|size) (high|above))\b/i, weight: 1.5, label: 'memory pressure' },
  ],
  WORKER: [
    { re: /\b(worker|job|queue|consumer|bull|agenda)\b.{0,40}\b(stalled|stuck|crash(ed)?|died|backlog|not processing|failed)\b/i, weight: 3, label: 'background worker stalled' },
  ],
};

const DEFAULT_ACTIONS: Record<Category, { withDeploy: ActionId[]; withoutDeploy: ActionId[] }> = {
  DATABASE: {
    withDeploy: ['ROLLBACK_DEPLOYMENT', 'RESTORE_CONFIGURATION', 'RESTART_SERVICE'],
    withoutDeploy: ['RESTART_SERVICE', 'RESTORE_CONFIGURATION', 'RETRY_API'],
  },
  DEPLOYMENT: {
    withDeploy: ['ROLLBACK_DEPLOYMENT', 'RESTART_SERVICE'],
    withoutDeploy: ['ROLLBACK_DEPLOYMENT', 'RESTART_SERVICE'],
  },
  CONFIGURATION: {
    withDeploy: ['RESTORE_CONFIGURATION', 'ROLLBACK_DEPLOYMENT'],
    withoutDeploy: ['RESTORE_CONFIGURATION', 'RESTART_SERVICE'],
  },
  AVAILABILITY: {
    withDeploy: ['ROLLBACK_DEPLOYMENT', 'RESTART_SERVICE'],
    withoutDeploy: ['RESTART_SERVICE', 'RETRY_API'],
  },
  HTTP_ERRORS: {
    withDeploy: ['ROLLBACK_DEPLOYMENT', 'RESTART_SERVICE', 'RETRY_API'],
    withoutDeploy: ['RETRY_API', 'RESTART_SERVICE'],
  },
  LATENCY: {
    withDeploy: ['ROLLBACK_DEPLOYMENT', 'SCALE_OR_DROP_CACHE'],
    withoutDeploy: ['SCALE_OR_DROP_CACHE', 'RESTART_SERVICE'],
  },
  CPU: { withDeploy: ['RESTART_SERVICE', 'ROLLBACK_DEPLOYMENT'], withoutDeploy: ['RESTART_SERVICE', 'SCALE_OR_DROP_CACHE'] },
  MEMORY: { withDeploy: ['RESTART_SERVICE', 'ROLLBACK_DEPLOYMENT'], withoutDeploy: ['RESTART_SERVICE', 'SCALE_OR_DROP_CACHE'] },
  WORKER: { withDeploy: ['WORKER_RECOVERY', 'ROLLBACK_DEPLOYMENT'], withoutDeploy: ['WORKER_RECOVERY', 'RESTART_SERVICE'] },
  UNKNOWN: { withDeploy: [], withoutDeploy: [] },
};

const DEFAULT_APPROVAL: readonly ActionId[] = ['ROLLBACK_DEPLOYMENT', 'RESTORE_CONFIGURATION'];

/** Deploys within this window before the failure are considered correlated. */
export const DEPLOY_CORRELATION_MS = 30 * 60_000;
/** Confidence ceilings: Memory OFF is generic (no history), ON may use recalled successes. */
export const CONFIDENCE_CAP = { off: 0.62, on: 0.95, base: 0.88 } as const;
export const MEMORY_SUCCESS_BOOST = 0.12;

export interface DeterministicAnalysis {
  scores: Record<Category, number>;
  category: Category;
  baseConfidence: number;
  correlatedDeploy: InvestigationDeployment | null;
}

const ts = (s: string | null | undefined): number => (s ? Date.parse(s) : NaN);

function failureStart(ctx: InvestigationContext): number {
  const t = ts(ctx.incident.failureStartedAt) || ts(ctx.incident.detectedAt);
  return Number.isFinite(t) ? t : Date.now();
}

function correlatedDeploy(ctx: InvestigationContext): InvestigationDeployment | null {
  const start = failureStart(ctx);
  const candidates = ctx.deployments
    .filter((d) => {
      const t = ts(d.deployedAt);
      return Number.isFinite(t) && t <= start + 60_000 && start - t <= DEPLOY_CORRELATION_MS;
    })
    .sort((a, b) => ts(b.deployedAt) - ts(a.deployedAt));
  return candidates[0] ?? null;
}

interface Hit {
  category: Category;
  label: string;
  ref: string;
  weight: number;
}

function scanLogs(ctx: InvestigationContext): { hits: Hit[]; suspicious: number } {
  const hits: Hit[] = [];
  let suspicious = 0;
  for (const log of ctx.logs) {
    // Suspicious (possible injection) lines are never used as evidence for a decision.
    if (log.suspicious || isSuspicious(log.message)) {
      suspicious++;
      continue;
    }
    for (const [cat, sigs] of Object.entries(SIGNATURES) as Array<[Category, Signature[]]>) {
      for (const s of sigs) {
        if (s.re.test(log.message)) {
          const levelWeight = log.level === 'error' || log.level === 'fatal' ? 1 : 0.5;
          hits.push({ category: cat, label: s.label, ref: `log:${log.id}`, weight: s.weight * levelWeight });
        }
      }
    }
  }
  return { hits, suspicious };
}

interface MetricFinding {
  category: Category;
  label: string;
  refs: string[];
  weight: number;
}

function scanMetrics(ctx: InvestigationContext): MetricFinding[] {
  const out: MetricFinding[] = [];
  const pick = (pred: (m: InvestigationContext['metrics'][number]) => boolean) =>
    ctx.metrics.filter(pred).map((m) => `metric:${m.id}`);
  const maxOf = (f: (m: InvestigationContext['metrics'][number]) => number | null) =>
    ctx.metrics.reduce((acc, m) => Math.max(acc, f(m) ?? 0), 0);

  const err = pick((m) => (m.errorRate ?? 0) >= 10);
  if (err.length) out.push({ category: 'HTTP_ERRORS', label: `error rate up to ${maxOf((m) => m.errorRate).toFixed(1)}%`, refs: err, weight: 1.5 });
  const slow = pick((m) => (m.responseTime ?? 0) >= 2000);
  if (slow.length) out.push({ category: 'LATENCY', label: `response time up to ${Math.round(maxOf((m) => m.responseTime))}ms`, refs: slow, weight: 1.5 });
  const cpu = pick((m) => (m.cpuUsage ?? 0) >= 85);
  if (cpu.length) out.push({ category: 'CPU', label: `CPU up to ${maxOf((m) => m.cpuUsage).toFixed(0)}%`, refs: cpu, weight: 2.5 });
  const mem = pick((m) => (m.memoryUsage ?? 0) >= 90);
  if (mem.length) out.push({ category: 'MEMORY', label: `memory up to ${maxOf((m) => m.memoryUsage).toFixed(0)}%`, refs: mem, weight: 2.5 });
  const down = pick((m) => m.status === 'unhealthy' && (m.statusCode == null || m.statusCode === 0 || m.statusCode >= 502));
  if (down.length) out.push({ category: 'AVAILABILITY', label: 'health checks failing', refs: down, weight: 1.5 });
  return out;
}

const emptyScores = (): Record<Category, number> =>
  Object.fromEntries(CATEGORIES.map((c) => [c, 0])) as Record<Category, number>;

export function analyse(ctx: InvestigationContext): DeterministicAnalysis & {
  hits: Hit[];
  metricFindings: MetricFinding[];
  suspicious: number;
} {
  const scores = emptyScores();
  const { hits, suspicious } = scanLogs(ctx);
  // Cap each signature label's contribution so one noisy line type does not dominate.
  const perLabel = new Map<string, number>();
  for (const h of hits) {
    const key = `${h.category}|${h.label}`;
    const used = perLabel.get(key) ?? 0;
    const add = Math.max(0, Math.min(h.weight, 6 - used));
    perLabel.set(key, used + add);
    scores[h.category] += add;
  }
  const metricFindings = scanMetrics(ctx);
  for (const f of metricFindings) scores[f.category] += f.weight;

  const deploy = correlatedDeploy(ctx);
  if (deploy) {
    scores.DEPLOYMENT += 1;
    // A deploy right before DB/config symptoms is the classic "bad release changed settings".
    if (scores.DATABASE > 0) scores.DATABASE += 1;
    if (scores.CONFIGURATION > 0) scores.CONFIGURATION += 1;
    if (deploy.status === 'FAILED') scores.DEPLOYMENT += 2;
  }
  if (ctx.configChanges.length) scores.CONFIGURATION += 1.5;

  const ranked = (Object.entries(scores) as Array<[Category, number]>)
    .filter(([c]) => c !== 'UNKNOWN')
    .sort((a, b) => b[1] - a[1]);
  const [topCat, top] = ranked[0] ?? ['UNKNOWN', 0];
  const second = ranked[1]?.[1] ?? 0;
  const category: Category = top >= 1.5 ? topCat : ctx.incident.category ?? 'UNKNOWN';

  const sources =
    (hits.some((h) => h.category === category) ? 1 : 0) +
    (metricFindings.some((m) => m.category === category) || metricFindings.length ? 1 : 0) +
    (deploy ? 1 : 0);
  const strength = Math.min(1, top / 7);
  const margin = top > 0 ? (top - second) / top : 0;
  const baseConfidence =
    category === 'UNKNOWN'
      ? 0.25
      : Math.min(CONFIDENCE_CAP.base, 0.3 + 0.3 * strength + 0.15 * margin + 0.05 * sources);
  return { scores, category, baseConfidence, correlatedDeploy: deploy, hits, metricFindings, suspicious };
}

function severityFor(ctx: InvestigationContext, category: Category): Severity {
  const maxErr = ctx.metrics.reduce((a, m) => Math.max(a, m.errorRate ?? 0), 0);
  const down = ctx.metrics.some((m) => m.status === 'unhealthy');
  let sev: Severity = 'P2';
  if (category === 'UNKNOWN') sev = 'P3';
  else if ((['DATABASE', 'AVAILABILITY', 'DEPLOYMENT'] as Category[]).includes(category) && (down || maxErr >= 50)) sev = 'P0';
  else if (maxErr >= 20 || down) sev = 'P1';
  const hint = ctx.incident.severity;
  if (hint && SEVERITIES.indexOf(hint) < SEVERITIES.indexOf(sev)) sev = hint;
  return sev;
}

/** Memory facts relevant to action choice. Failed fixes are negative evidence (spec §10). */
export function memoryActionEvidence(matches: readonly MemoryMatch[]): {
  successes: Map<ActionId, MemoryMatch[]>;
  failures: Map<ActionId, MemoryMatch[]>;
} {
  const successes = new Map<ActionId, MemoryMatch[]>();
  const failures = new Map<ActionId, MemoryMatch[]>();
  for (const m of matches) {
    if (!m.actionId) continue;
    if (m.label === 'SUCCESSFUL_FIX' && m.recommendable) {
      successes.set(m.actionId, [...(successes.get(m.actionId) ?? []), m]);
    } else if (m.label === 'FAILED_FIX') {
      failures.set(m.actionId, [...(failures.get(m.actionId) ?? []), m]);
    }
  }
  return { successes, failures };
}

const APP_LABEL: Record<Category, string> = {
  DATABASE: 'Database connectivity failure',
  DEPLOYMENT: 'Faulty deployment',
  CONFIGURATION: 'Invalid configuration',
  AVAILABILITY: 'Service unavailable',
  HTTP_ERRORS: 'Elevated HTTP 5xx errors',
  LATENCY: 'High response latency',
  CPU: 'CPU saturation',
  MEMORY: 'Memory exhaustion',
  WORKER: 'Background worker failure',
  UNKNOWN: 'Unclassified degradation',
};

export class DeterministicProvider {
  readonly name = 'fallback' as const;
  readonly model = 'phoenix-rules-v1';

  investigate(ctx: InvestigationContext): InvestigationOutput {
    const a = analyse(ctx);
    const { category, correlatedDeploy: deploy } = a;
    const allowed = new Set(ctx.allowedActions);
    const memoryOn = ctx.memory !== null;
    const matches = ctx.memory?.matches ?? [];
    const { successes, failures } = memoryActionEvidence(matches);

    // Candidate actions: recalled successful fixes first, then category defaults.
    const defaults = deploy ? DEFAULT_ACTIONS[category].withDeploy : DEFAULT_ACTIONS[category].withoutDeploy;
    const ordered = [...successes.keys(), ...defaults];
    const candidates = [...new Set(ordered)].filter(
      (id) => allowed.has(id) && !(failures.has(id) && !successes.has(id)),
    );
    const recommended = candidates[0] ?? null;
    const alternatives = candidates.slice(1, 4);

    // Confidence: rule-based, memory-informed only when ON and a successful fix was recalled.
    let confidence = a.baseConfidence;
    const memorySuccess = recommended ? successes.get(recommended) : undefined;
    if (memoryOn && memorySuccess?.length) confidence = Math.min(CONFIDENCE_CAP.on, confidence + MEMORY_SUCCESS_BOOST);
    if (!memoryOn) confidence = Math.min(confidence, CONFIDENCE_CAP.off);
    confidence = Math.round(confidence * 100) / 100;

    // Facts (cited) and hypotheses.
    const facts: InvestigationOutput['facts'] = [];
    const byLabel = new Map<string, string[]>();
    for (const h of a.hits.filter((x) => x.category === category || x.weight >= 2)) {
      const refs = byLabel.get(h.label) ?? [];
      if (!refs.includes(h.ref)) refs.push(h.ref);
      byLabel.set(h.label, refs);
    }
    for (const [label, refs] of byLabel) {
      facts.push({ text: `Logs show ${label} (${refs.length} line${refs.length > 1 ? 's' : ''})`, evidenceRefs: refs.slice(0, 10) });
    }
    for (const f of a.metricFindings) {
      facts.push({ text: `Metrics: ${f.label}`, evidenceRefs: f.refs.slice(-10) });
    }
    if (deploy) {
      const start = failureStart(ctx);
      const mins = Math.max(0, Math.round((start - Date.parse(deploy.deployedAt)) / 60_000));
      facts.push({
        text: `Failure began ${mins} min after deploy ${deploy.previousVersion ?? '?'} -> ${deploy.version}`,
        evidenceRefs: [`deploy:${deploy.id}`],
      });
    }
    for (const c of ctx.configChanges.slice(0, 3)) {
      facts.push({ text: `Configuration change: ${c.key}`, evidenceRefs: [`config:${c.id}`] });
    }
    if (memoryOn) {
      for (const [, ms] of successes) {
        const m = ms[0] as MemoryMatch;
        facts.push({ text: `Past incident ${m.incidentNumber ?? m.memoryId} was fixed by ${m.actionId} (SUCCESSFUL_FIX)`, evidenceRefs: [`memory:${m.memoryId}`] });
      }
      for (const [, ms] of failures) {
        const m = ms[0] as MemoryMatch;
        facts.push({ text: `Past attempt ${m.actionId} on ${m.incidentNumber ?? m.memoryId} failed (FAILED_FIX: negative evidence)`, evidenceRefs: [`memory:${m.memoryId}`] });
      }
    }

    const hypotheses: InvestigationOutput['hypotheses'] = [];
    if (deploy && (category === 'DATABASE' || category === 'CONFIGURATION'))
      hypotheses.push({ text: `Release ${deploy.version} changed database/connection settings (host, credentials or pool size)`, likelihood: 0.7 });
    else if (deploy) hypotheses.push({ text: `Release ${deploy.version} introduced a regression`, likelihood: 0.6 });
    if (category === 'DATABASE') hypotheses.push({ text: 'Database is overloaded or the connection pool is exhausted', likelihood: deploy ? 0.3 : 0.55 });
    if (category === 'MEMORY') hypotheses.push({ text: 'Memory leak in a recently exercised code path', likelihood: 0.6 });
    if (category === 'LATENCY') hypotheses.push({ text: 'Downstream dependency or cache saturation slowing requests', likelihood: 0.5 });
    if (category === 'UNKNOWN') hypotheses.push({ text: 'Insufficient evidence to classify; manual investigation needed', likelihood: 0.5 });

    const service = ctx.logs.find((l) => l.service)?.service ?? ctx.incident.applicationName;
    const topLabel = a.hits.find((h) => h.category === category)?.label ?? a.metricFindings.find((f) => f.category === category)?.label;
    const rootCause =
      category === 'UNKNOWN'
        ? 'Root cause could not be determined from the available evidence'
        : deploy && (category === 'DATABASE' || category === 'CONFIGURATION')
          ? `${APP_LABEL[category]} correlated with deploy ${deploy.version}: probable incorrect connection/configuration in the release`
          : `${APP_LABEL[category]}${topLabel ? `: ${topLabel}` : ''}`;
    const memoryInfluence = !memoryOn
      ? null
      : memorySuccess?.length
        ? `Recalled ${memorySuccess.length} successful fix(es) with ${recommended} (e.g. ${memorySuccess[0]?.incidentNumber ?? memorySuccess[0]?.memoryId})${failures.size ? `; ${failures.size} failed action(s) treated as negative evidence` : ''}`
        : matches.length
          ? `Recalled ${matches.length} related memories; none was a successful fix for this category${failures.size ? `; avoided previously failed action(s): ${[...failures.keys()].join(', ')}` : ''}`
          : 'No similar past incidents recalled';
    const approvalSet = new Set(ctx.approvalRequiredActions ?? DEFAULT_APPROVAL);
    const severity = severityFor(ctx, category);

    return {
      problem: `${APP_LABEL[category]} on ${ctx.incident.applicationName}`,
      affectedService: service,
      rootCause,
      category,
      severity,
      confidence,
      facts: facts.slice(0, 20),
      hypotheses: hypotheses.slice(0, 10),
      impact:
        severity === 'P0'
          ? `${ctx.incident.applicationName} is failing for most requests`
          : `${ctx.incident.applicationName} is degraded for part of its traffic`,
      recommendedActionId: recommended,
      alternativeActionIds: alternatives,
      requiresApproval: recommended ? approvalSet.has(recommended) : true,
      memoryInfluence,
      summary: `Rule-based analysis (fallback engine) classified the incident as ${category} with ${Math.round(confidence * 100)}% confidence. ${rootCause}.${recommended ? ` Recommended action: ${recommended}.` : ' No permitted action is recommended; escalate to an engineer.'}${a.suspicious ? ` ${a.suspicious} suspicious telemetry line(s) were ignored as possible prompt injection.` : ''}`,
      source: 'fallback',
    };
  }
}

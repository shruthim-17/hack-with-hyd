import {
  DEFAULTS,
  DOMAIN_EVENTS,
  type MetricSnapshot,
  type RecoveryAction,
  type VerificationProgress,
} from '@phoenix/shared';
import { HealingError } from '../actions/errors';
import {
  realSleep,
  systemClock,
  toSnapshot,
  type Clock,
  type EventBus,
  type ExecutionRepo,
  type HealthProbe,
  type HealthSample,
  type IncidentState,
  type Sleep,
  type TimelineSink,
} from '../actions/ports';
import type { IncidentResponseEngine } from './incidentResponseEngine';

// ---------------------------------------------------------------- verification pass (RESOLVED token)

/** Proof that verification passed. Only this module can mint one; each can be redeemed once. */
export interface VerificationPass {
  readonly incidentId: string;
  readonly recoveryActionId: string;
  readonly passed: true;
  readonly issuedAt: string;
}
const issuedPasses = new WeakSet<object>();

function mintPass(incidentId: string, recoveryActionId: string, at: Date): VerificationPass {
  const pass: VerificationPass = Object.freeze({
    incidentId,
    recoveryActionId,
    passed: true as const,
    issuedAt: at.toISOString(),
  });
  issuedPasses.add(pass);
  return pass;
}

/** Consumes a pass. True only for a genuine, unused pass issued for `incidentId`. */
export function redeemVerificationPass(pass: unknown, incidentId: string): boolean {
  if (typeof pass !== 'object' || pass === null || !issuedPasses.has(pass)) return false;
  issuedPasses.delete(pass);
  return (pass as VerificationPass).incidentId === incidentId && (pass as VerificationPass).passed === true;
}

// ---------------------------------------------------------------- types

export interface VerificationThresholds {
  latencyMs: number;
  errorRatePct: number;
  cpuPct: number;
  memoryPct: number;
}

export interface ObserveOptions {
  windowSeconds: number;
  minHealthySamples: number;
  /** Defaults to window / minHealthySamples. */
  sampleIntervalMs?: number;
  /** Give up after `windowSeconds * maxWindowFactor`. Default 2. */
  maxWindowFactor?: number;
}

export interface SampleCheck {
  healthy: boolean;
  failures: string[];
  snapshot: MetricSnapshot;
}

export interface MetricComparison {
  metric: 'responseTime' | 'errorRate' | 'cpuUsage' | 'memoryUsage' | 'status';
  before: number | string | null;
  after: number | string | null;
  improved: boolean | null;
}

export interface VerificationResult {
  passed: boolean;
  samples: number;
  consecutiveHealthy: number;
  required: number;
  windowSeconds: number;
  elapsedSeconds: number;
  before: MetricSnapshot | null;
  after: MetricSnapshot | null;
  comparison: MetricComparison[];
  reason: string;
}

export interface VerifyRecoveryInput {
  incident: Pick<IncidentState, 'id' | 'number' | 'applicationId' | 'applicationName'>;
  recoveryActionId: string;
  before: MetricSnapshot | null;
}

export type VerifyRecoveryOutcome =
  | { passed: true; result: VerificationResult; recovery: RecoveryAction; incident: IncidentState }
  | { passed: false; result: VerificationResult; recovery: RecoveryAction; incident: IncidentState };

export interface VerificationEngineDeps {
  probe: HealthProbe;
  executions: ExecutionRepo;
  incidentEngine: Pick<IncidentResponseEngine, 'resolveVerified' | 'escalate'>;
  timeline: TimelineSink;
  events: EventBus;
  clock?: Clock;
  sleep?: Sleep;
  /** `demo` → 15s window, otherwise 60s (spec §12). */
  mode?: 'demo' | 'default';
  windowSeconds?: number;
  minHealthySamples?: number;
  sampleIntervalMs?: number;
  thresholds?: Partial<VerificationThresholds>;
}

export const DEFAULT_THRESHOLDS: VerificationThresholds = {
  latencyMs: DEFAULTS.detection.latencyMs,
  errorRatePct: DEFAULTS.detection.errorRatePct,
  cpuPct: DEFAULTS.detection.cpuPct,
  memoryPct: DEFAULTS.detection.memoryPct,
};

const HEALTHY_STATUSES = new Set(['healthy', 'HEALTHY']);

/** Checks 1-4 of spec §12 on one sample: health, availability, latency, error rate (+ CPU/memory). */
export function checkSample(sample: HealthSample, t: VerificationThresholds): SampleCheck {
  const failures: string[] = [];
  if (!sample.healthOk) failures.push('health endpoint not OK');
  if (!sample.endpointAvailable) failures.push('endpoint unavailable');
  if (sample.responseTime !== null && sample.responseTime >= t.latencyMs)
    failures.push(`latency ${Math.round(sample.responseTime)}ms ≥ ${t.latencyMs}ms`);
  if (sample.errorRate !== null && sample.errorRate >= t.errorRatePct)
    failures.push(`error rate ${sample.errorRate}% ≥ ${t.errorRatePct}%`);
  if (sample.cpuUsage !== null && sample.cpuUsage >= t.cpuPct)
    failures.push(`CPU ${sample.cpuUsage}% ≥ ${t.cpuPct}%`);
  if (sample.memoryUsage !== null && sample.memoryUsage >= t.memoryPct)
    failures.push(`memory ${sample.memoryUsage}% ≥ ${t.memoryPct}%`);
  if (!HEALTHY_STATUSES.has(sample.status)) failures.push(`status ${sample.status}`);
  return { healthy: failures.length === 0, failures, snapshot: toSnapshot(sample) };
}

/** Step 5: before/after comparison (lower is better for every numeric metric). */
export function compareSnapshots(before: MetricSnapshot | null, after: MetricSnapshot | null): MetricComparison[] {
  const numeric = ['responseTime', 'errorRate', 'cpuUsage', 'memoryUsage'] as const;
  const rows: MetricComparison[] = numeric.map((metric) => {
    const b = before?.[metric] ?? null;
    const a = after?.[metric] ?? null;
    return { metric, before: b, after: a, improved: b === null || a === null ? null : a <= b };
  });
  rows.push({
    metric: 'status',
    before: before?.status ?? null,
    after: after?.status ?? null,
    improved: after ? HEALTHY_STATUSES.has(after.status) : null,
  });
  return rows;
}

const UNREACHABLE: HealthSample = {
  healthOk: false,
  endpointAvailable: false,
  responseTime: null,
  errorRate: null,
  cpuUsage: null,
  memoryUsage: null,
  status: 'unreachable',
};

/**
 * Independent recovery verification (spec §12). Uses its own HealthProbe, never the healing
 * handler's result. Success → MONITORING→RESOLVED via a minted pass; failure → never resolves,
 * records the failed attempt and escalates.
 */
export class VerificationEngine {
  private readonly clock: Clock;
  private readonly sleep: Sleep;
  private readonly thresholds: VerificationThresholds;
  private readonly options: ObserveOptions;

  constructor(private readonly deps: VerificationEngineDeps) {
    this.clock = deps.clock ?? systemClock;
    this.sleep = deps.sleep ?? realSleep;
    this.thresholds = { ...DEFAULT_THRESHOLDS, ...deps.thresholds };
    this.options = {
      windowSeconds: deps.windowSeconds ?? DEFAULTS.verification.windowSeconds[deps.mode ?? 'default'],
      minHealthySamples: deps.minHealthySamples ?? DEFAULTS.verification.minHealthySamples,
      sampleIntervalMs: deps.sampleIntervalMs,
    };
  }

  /** Steps 1-6: sample until ≥N consecutive healthy samples AND the stability window has elapsed. */
  async observe(
    applicationId: string,
    before: MetricSnapshot | null,
    onSample?: (check: SampleCheck, consecutive: number, elapsedSeconds: number) => Promise<void> | void,
    opts: ObserveOptions = this.options,
  ): Promise<VerificationResult> {
    const windowMs = opts.windowSeconds * 1000;
    const required = Math.max(1, opts.minHealthySamples);
    const interval = opts.sampleIntervalMs ?? Math.max(1, Math.floor(windowMs / required));
    const deadlineMs = windowMs * (opts.maxWindowFactor ?? 2);
    const start = this.clock.now().getTime();

    let samples = 0;
    let consecutive = 0;
    for (;;) {
      let raw: HealthSample;
      try {
        raw = await this.deps.probe.sample(applicationId);
      } catch {
        raw = UNREACHABLE;
      }
      const check = checkSample(raw, this.thresholds);
      samples++;
      consecutive = check.healthy ? consecutive + 1 : 0;
      const elapsedMs = this.clock.now().getTime() - start;
      await onSample?.(check, consecutive, elapsedMs / 1000);

      const base = {
        samples,
        consecutiveHealthy: consecutive,
        required,
        windowSeconds: opts.windowSeconds,
        elapsedSeconds: elapsedMs / 1000,
        before,
        after: check.snapshot,
        comparison: compareSnapshots(before, check.snapshot),
      };
      if (consecutive >= required && elapsedMs >= windowMs) {
        return {
          ...base,
          passed: true,
          reason: `${consecutive} consecutive healthy samples over a ${opts.windowSeconds}s stability window`,
        };
      }
      if (elapsedMs + interval > deadlineMs) {
        return {
          ...base,
          passed: false,
          reason: check.healthy
            ? `Service not stable for ${opts.windowSeconds}s (${consecutive}/${required} consecutive healthy samples)`
            : `Still unhealthy after ${Math.round(elapsedMs / 1000)}s: ${check.failures.join('; ')}`,
        };
      }
      await this.sleep(interval);
    }
  }

  /** Step 7: verify the recovery action, then resolve (pass) or escalate (fail). */
  async verifyRecovery(input: VerifyRecoveryInput): Promise<VerifyRecoveryOutcome> {
    const { incident } = input;
    const recovery = await this.deps.executions.findById(input.recoveryActionId);
    if (!recovery || recovery.incidentId !== incident.id) {
      throw new HealingError('NOT_FOUND', 'Recovery action not found for this incident');
    }

    let result: VerificationResult;
    if (recovery.status !== 'SUCCEEDED') {
      result = {
        passed: false,
        samples: 0,
        consecutiveHealthy: 0,
        required: this.options.minHealthySamples,
        windowSeconds: this.options.windowSeconds,
        elapsedSeconds: 0,
        before: input.before,
        after: null,
        comparison: compareSnapshots(input.before, null),
        reason: `Recovery action ${recovery.status.toLowerCase()}: ${recovery.error ?? 'no result'}`,
      };
    } else {
      await this.deps.timeline.append({
        incidentId: incident.id,
        stage: 'VERIFY',
        type: 'verification.started',
        message: `Verifying ${recovery.actionId}: ${this.options.minHealthySamples} consecutive healthy samples over ${this.options.windowSeconds}s`,
        actor: 'phoenix-verification',
        data: { recoveryActionId: recovery.id },
      });
      result = await this.observe(incident.applicationId, input.before, async (check, consecutive, elapsed) => {
        const progress: VerificationProgress = {
          incidentId: incident.id,
          recoveryActionId: recovery.id,
          sample: consecutive,
          required: this.options.minHealthySamples,
          healthy: check.healthy,
          metrics: check.snapshot,
          windowSeconds: this.options.windowSeconds,
          elapsedSeconds: elapsed,
        };
        await this.deps.events.emit(DOMAIN_EVENTS.VERIFICATION_PROGRESS, progress);
      });
    }

    const updated =
      (await this.deps.executions.update(recovery.id, {
        verification: {
          passed: result.passed,
          before: result.before,
          after: result.after,
          samples: result.samples,
          reason: result.reason,
        },
      })) ?? recovery;

    if (result.passed) {
      await this.deps.timeline.append({
        incidentId: incident.id,
        stage: 'VERIFY',
        type: 'recovery.verified',
        message: `Recovery verified: ${result.reason}`,
        actor: 'phoenix-verification',
        data: { recoveryActionId: recovery.id, comparison: result.comparison },
      });
      await this.deps.events.emit(DOMAIN_EVENTS.RECOVERY_VERIFIED, updated);
      const pass = mintPass(incident.id, recovery.id, this.clock.now());
      const resolved = await this.deps.incidentEngine.resolveVerified(
        incident.id,
        pass,
        `Verified recovery by ${recovery.actionId}`,
      );
      return { passed: true, result, recovery: updated, incident: resolved };
    }

    await this.deps.timeline.append({
      incidentId: incident.id,
      stage: 'VERIFY',
      type: 'verification.failed',
      message: `Verification failed: ${result.reason}. Automatic execution stopped; escalating to a human.`,
      actor: 'phoenix-verification',
      data: { recoveryActionId: recovery.id, comparison: result.comparison },
    });
    await this.deps.events.emit(DOMAIN_EVENTS.RECOVERY_FAILED, updated);
    const escalated = await this.deps.incidentEngine.escalate(
      incident.id,
      'MONITORING',
      `Verification failed after ${recovery.actionId}: ${result.reason}`,
      'phoenix-verification',
    );
    return { passed: false, result, recovery: updated, incident: escalated };
  }
}

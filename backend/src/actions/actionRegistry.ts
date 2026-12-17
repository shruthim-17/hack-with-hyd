import {
  ACTION_IDS,
  actionDefinitionSchema,
  type ActionDefinition,
  type ActionId,
  type PolicyDecision,
  type SafetyPolicy,
} from '@phoenix/shared';
import {
  restartServiceHandler,
  restoreConfigurationHandler,
  rollbackDeploymentHandler,
  workerRecoveryHandler,
} from './handlers/controlHandlers';
import { manualOnlyHandler } from './handlers/manualOnlyHandler';
import { retryApiHandler } from './handlers/retryApiHandler';
import { evaluate } from './safetyPolicy';
import type { ActionContext, PreconditionResult, RegisteredAction } from './types';

const ok = (reason = 'preconditions met'): PreconditionResult => ({ ok: true, reason });
const fail = (reason: string): PreconditionResult => ({ ok: false, reason });

/** Central allow-list of recovery actions (spec §11.1). Nothing outside this list can ever run. */
const BUILTIN_ACTIONS: Record<ActionId, RegisteredAction> = {
  RESTART_SERVICE: {
    id: 'RESTART_SERVICE',
    name: 'Restart service',
    description:
      'Graceful in-process restart of the service through the signed control API. Clears crashed, hung, CPU- or memory-saturated processes.',
    applicableCategories: ['AVAILABILITY', 'HTTP_ERRORS', 'LATENCY', 'CPU', 'MEMORY', 'UNKNOWN'],
    riskLevel: 'LOW',
    requiredRole: 'DEVOPS',
    mode: 'AUTOMATIC',
    timeoutMs: 20_000,
    verificationCriteria:
      '/health returns 200, error rate below threshold, p95 latency below threshold for the stability window',
    onFailure: 'escalate',
    maxAttemptsPerIncident: 2,
    cooldownMs: 30_000,
    expectedResult: 'Service back to HEALTHY within ~10s; in-flight requests drained gracefully',
    blastRadius: 'Single service instance; ~2-5s of refused connections during restart',
    preconditions: (ctx) => {
      const s = ctx.controlState;
      if (s && s.healthy && s.activeFaults.length === 0)
        return fail('Service reports healthy with no active faults; restart not needed');
      return ok();
    },
    handler: restartServiceHandler,
    runbook: [
      'Check /health and recent error logs for the service',
      'Trigger a graceful restart from the control plane',
      'Watch error rate and latency for 60s',
    ],
  },
  RETRY_API: {
    id: 'RETRY_API',
    name: 'Retry API with backoff',
    description:
      'Re-checks the failing API with bounded exponential backoff and jitter (max 4 tries, 8s cap). Read-only; for transient failures.',
    applicableCategories: ['HTTP_ERRORS', 'LATENCY', 'AVAILABILITY'],
    riskLevel: 'LOW',
    requiredRole: 'DEVOPS',
    mode: 'AUTOMATIC',
    timeoutMs: 40_000,
    verificationCriteria: 'Service reports healthy within 4 tries; error rate below threshold',
    onFailure: 'escalate',
    maxAttemptsPerIncident: 1,
    cooldownMs: 15_000,
    expectedResult: 'Transient errors clear without intervention',
    blastRadius: 'None: read-only probing',
    preconditions: () => ok(),
    handler: retryApiHandler,
    runbook: ['Retry the failing request with backoff', 'Escalate if errors persist after 4 tries'],
  },
  ROLLBACK_DEPLOYMENT: {
    id: 'ROLLBACK_DEPLOYMENT',
    name: 'Roll back deployment',
    description:
      'Switches the service to the previous known-good release recorded in DeploymentEvent. Fixes failures correlated with a recent deploy.',
    applicableCategories: [
      'DEPLOYMENT',
      'DATABASE',
      'HTTP_ERRORS',
      'LATENCY',
      'AVAILABILITY',
      'CONFIGURATION',
      'UNKNOWN',
    ],
    riskLevel: 'HIGH',
    requiredRole: 'DEVOPS',
    mode: 'HUMAN_APPROVAL',
    timeoutMs: 30_000,
    verificationCriteria:
      'Previous release serving; checkout succeeds; error rate and latency back under thresholds for the stability window',
    onFailure: 'escalate',
    maxAttemptsPerIncident: 1,
    cooldownMs: 120_000,
    expectedResult: 'Service runs the previous known-good version; regression introduced by the deploy disappears',
    blastRadius: 'Whole service: features shipped in the failed release are reverted',
    preconditions: (ctx) => {
      const s = ctx.controlState;
      if (!s) return fail('Deployment state unavailable; cannot determine a rollback target');
      if (!s.previousVersion) return fail('No previous known-good release recorded');
      if (s.previousVersion === s.currentVersion)
        return fail('Already running the previous known-good release');
      return ok(`Rollback target ${s.previousVersion} available`);
    },
    handler: rollbackDeploymentHandler,
    runbook: [
      'Confirm the failure started after the latest deployment',
      'Roll back to the previous known-good release',
      'Verify checkout and DB-backed endpoints recover',
      'Open a follow-up for the failed release',
    ],
  },
  RESTORE_CONFIGURATION: {
    id: 'RESTORE_CONFIGURATION',
    name: 'Restore configuration',
    description:
      'Restores the last known-good configuration snapshot (stored encrypted). Fixes failures correlated with a config change.',
    applicableCategories: ['CONFIGURATION', 'HTTP_ERRORS', 'DATABASE', 'AVAILABILITY', 'UNKNOWN'],
    riskLevel: 'MEDIUM',
    requiredRole: 'DEVOPS',
    mode: 'HUMAN_APPROVAL',
    timeoutMs: 20_000,
    verificationCriteria: 'Service healthy on the restored config for the stability window',
    onFailure: 'escalate',
    maxAttemptsPerIncident: 1,
    cooldownMs: 60_000,
    expectedResult: 'Service reloads the last known-good configuration and recovers',
    blastRadius: 'Single service: recent config changes are reverted',
    preconditions: (ctx) => {
      const s = ctx.controlState;
      if (!s) return fail('Configuration state unavailable');
      if (!s.configSnapshotAvailable) return fail('No last known-good configuration snapshot');
      return ok();
    },
    handler: restoreConfigurationHandler,
    runbook: [
      'Diff the current config against the last known-good snapshot',
      'Restore the snapshot',
      'Verify the service recovers',
    ],
  },
  WORKER_RECOVERY: {
    id: 'WORKER_RECOVERY',
    name: 'Recover worker',
    description: 'Restarts the isolated background worker process of the service.',
    applicableCategories: ['WORKER', 'CPU', 'MEMORY', 'UNKNOWN'],
    riskLevel: 'LOW',
    requiredRole: 'DEVOPS',
    mode: 'AUTOMATIC',
    timeoutMs: 20_000,
    verificationCriteria: 'Worker reports healthy; queue drains; service healthy for the stability window',
    onFailure: 'escalate',
    maxAttemptsPerIncident: 2,
    cooldownMs: 30_000,
    expectedResult: 'Worker back online and processing jobs',
    blastRadius: 'Background jobs paused for a few seconds; API traffic unaffected',
    preconditions: (ctx) => {
      if (ctx.controlState && ctx.controlState.workerHealthy)
        return fail('Worker reports healthy; recovery not needed');
      return ok();
    },
    handler: workerRecoveryHandler,
    runbook: ['Inspect worker logs', 'Restart the worker', 'Confirm the job queue drains'],
  },
  SCALE_OR_DROP_CACHE: {
    id: 'SCALE_OR_DROP_CACHE',
    name: 'Scale out or drop cache',
    description: 'Clears the service cache or sheds load under memory/CPU pressure. Runbook only.',
    applicableCategories: ['MEMORY', 'CPU', 'LATENCY'],
    riskLevel: 'MEDIUM',
    requiredRole: 'ADMIN',
    mode: 'MANUAL_ONLY',
    timeoutMs: 20_000,
    verificationCriteria: 'Memory and CPU back under thresholds for the stability window',
    onFailure: 'escalate',
    maxAttemptsPerIncident: 1,
    cooldownMs: 300_000,
    expectedResult: 'Resource pressure relieved; cold-cache latency for a few minutes',
    blastRadius: 'Whole service: cache warm-up latency, possible extra infrastructure cost',
    preconditions: () => ok(),
    handler: manualOnlyHandler,
    runbook: [
      'Confirm sustained memory/CPU pressure on the service',
      'Flush the application cache or enable load shedding',
      'Scale out if pressure persists; watch cost',
    ],
  },
};

export type ActionOverrides = Partial<Record<ActionId, Partial<RegisteredAction>>>;

export class ActionRegistry {
  private readonly actions: ReadonlyMap<ActionId, RegisteredAction>;

  constructor(overrides: ActionOverrides = {}) {
    const map = new Map<ActionId, RegisteredAction>();
    for (const id of ACTION_IDS) {
      const merged = { ...BUILTIN_ACTIONS[id], ...overrides[id], id };
      if (merged.riskLevel === 'HIGH' || merged.riskLevel === 'CRITICAL') {
        if (merged.mode === 'AUTOMATIC') merged.mode = 'HUMAN_APPROVAL';
      }
      map.set(id, Object.freeze(merged));
    }
    this.actions = map;
  }

  has(id: string): id is ActionId {
    return this.actions.has(id as ActionId);
  }

  get(id: ActionId): RegisteredAction {
    const action = this.actions.get(id);
    if (!action) throw new Error(`Unknown action ${id}`);
    return action;
  }

  list(): RegisteredAction[] {
    return [...this.actions.values()];
  }

  /** Serialisable definitions for the API / UI (no handlers). */
  definitions(): ActionDefinition[] {
    return this.list().map((a) => actionDefinitionSchema.parse(a));
  }

  /** Policy decision for every action applicable to the incident category. */
  evaluateAll(ctx: ActionContext, policy: SafetyPolicy): PolicyDecision[] {
    return this.list()
      .filter((a) => a.applicableCategories.includes(ctx.category))
      .map((a) => evaluate(a, ctx, policy));
  }

  /**
   * The action ids the AI may choose from for this incident: applicable to the category and
   * allowed by policy (automatic or with approval). Build the AI output enum from this list.
   */
  listPermittedActions(ctx: ActionContext, policy: SafetyPolicy): ActionId[] {
    return this.evaluateAll(ctx, policy)
      .filter((d) => d.allowed)
      .map((d) => d.actionId);
  }
}

export const defaultActionRegistry = new ActionRegistry();

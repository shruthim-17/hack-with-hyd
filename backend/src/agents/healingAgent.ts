import type { ActionId, Category, FaultScenario, PolicyDecision } from '@phoenix/shared';
import type { ActionRegistry } from '../actions/actionRegistry';

/**
 * Healing agent helpers. The AI never invents actions: it receives this catalogue of permitted
 * actions and may only answer with one of their ids; the backend policy decides the rest.
 */
export interface PermittedActionBrief {
  id: ActionId;
  name: string;
  description: string;
  riskLevel: string;
  requiresApproval: boolean;
  expectedResult: string;
  blastRadius: string;
}

export function describePermittedActions(
  registry: ActionRegistry,
  decisions: PolicyDecision[],
): PermittedActionBrief[] {
  return decisions
    .filter((d) => d.allowed)
    .map((d) => {
      const a = registry.get(d.actionId);
      return {
        id: a.id,
        name: a.name,
        description: a.description,
        riskLevel: a.riskLevel,
        requiresApproval: d.requiresApproval,
        expectedResult: a.expectedResult,
        blastRadius: a.blastRadius,
      };
    });
}

/** Plain-text catalogue for the AI prompt (trusted, server-authored; not telemetry). */
export function renderActionCatalogue(briefs: PermittedActionBrief[]): string {
  if (briefs.length === 0) return 'No recovery action is permitted for this incident. Recommend escalation.';
  return briefs
    .map(
      (b) =>
        `- ${b.id} (${b.riskLevel} risk${b.requiresApproval ? ', needs human approval' : ', automatic'}): ${b.description} Expected: ${b.expectedResult}`,
    )
    .join('\n');
}

/** Which action actually fixes each demo fault (spec §17). Used by the deterministic fallback. */
export const FAULT_FIX: Record<FaultScenario, ActionId> = {
  SERVER_UNAVAILABLE: 'RESTART_SERVICE',
  HTTP_500: 'RESTART_SERVICE',
  SLOW_API: 'RESTART_SERVICE',
  HIGH_CPU: 'RESTART_SERVICE',
  HIGH_MEMORY: 'RESTART_SERVICE',
  DB_TIMEOUT: 'ROLLBACK_DEPLOYMENT',
  INVALID_CONFIG: 'RESTORE_CONFIGURATION',
  FAILED_DEPLOYMENT: 'ROLLBACK_DEPLOYMENT',
};

const CATEGORY_PREFERENCE: Record<Category, ActionId[]> = {
  DEPLOYMENT: ['ROLLBACK_DEPLOYMENT', 'RESTART_SERVICE'],
  DATABASE: ['ROLLBACK_DEPLOYMENT', 'RESTORE_CONFIGURATION', 'RESTART_SERVICE'],
  CONFIGURATION: ['RESTORE_CONFIGURATION', 'ROLLBACK_DEPLOYMENT'],
  AVAILABILITY: ['RESTART_SERVICE', 'RETRY_API'],
  HTTP_ERRORS: ['RESTART_SERVICE', 'ROLLBACK_DEPLOYMENT', 'RETRY_API'],
  LATENCY: ['RESTART_SERVICE', 'RETRY_API', 'ROLLBACK_DEPLOYMENT'],
  CPU: ['RESTART_SERVICE', 'WORKER_RECOVERY'],
  MEMORY: ['RESTART_SERVICE', 'WORKER_RECOVERY'],
  WORKER: ['WORKER_RECOVERY', 'RESTART_SERVICE'],
  UNKNOWN: ['RESTART_SERVICE'],
};

/**
 * Deterministic recommendation (AI_PROVIDER=fallback): prefer the known fix for an observed fault,
 * then by category, and only among permitted ids. Returns null → escalate.
 */
export function pickFallbackAction(input: {
  category: Category;
  permitted: readonly ActionId[];
  recentDeployment?: boolean;
  activeFaults?: readonly FaultScenario[];
}): ActionId | null {
  const permitted = new Set(input.permitted);
  for (const fault of input.activeFaults ?? []) {
    const fix = FAULT_FIX[fault];
    if (permitted.has(fix)) return fix;
  }
  const prefs = [...CATEGORY_PREFERENCE[input.category]];
  if (input.recentDeployment) prefs.unshift('ROLLBACK_DEPLOYMENT');
  return prefs.find((id) => permitted.has(id)) ?? null;
}

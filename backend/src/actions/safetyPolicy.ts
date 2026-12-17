import {
  DEFAULTS,
  policyDecisionSchema,
  type ActionMode,
  type PolicyDecision,
  type SafetyPolicy,
} from '@phoenix/shared';
import type { ActionContext, RegisteredAction } from './types';

/** Safe default when no SystemConfiguration exists yet. */
export const DEFAULT_SAFETY_POLICY: SafetyPolicy = {
  allowAutomaticInProd: false,
  actionModes: {},
  disabledActions: [],
};

const MODE_STRICTNESS: Record<ActionMode, number> = {
  AUTOMATIC: 0,
  HUMAN_APPROVAL: 1,
  MANUAL_ONLY: 2,
};

const FAILED_STATUSES = new Set(['FAILED', 'TIMED_OUT']);

/**
 * Backend safety policy (spec §11.2). Pure and deterministic; independent of the AI and the UI.
 *  - disabled actions and unmet preconditions are denied
 *  - MANUAL_ONLY is never executable (runbook only)
 *  - AUTOMATIC only for LOW-risk actions in demo/dev; prod only when an Admin enabled it
 *  - HIGH/CRITICAL always require human approval, whatever the configured mode
 *  - at most 1 automatic attempt per incident+action; after any failed attempt no automatic retry
 *  - per-incident attempt cap and per-application cooldown
 */
export function evaluate(
  action: RegisteredAction,
  ctx: ActionContext,
  policy: SafetyPolicy = DEFAULT_SAFETY_POLICY,
): PolicyDecision {
  const reasons: string[] = [];
  const decide = (allowed: boolean, mode: ActionMode): PolicyDecision =>
    policyDecisionSchema.parse({
      actionId: action.id,
      allowed,
      mode,
      requiresApproval: allowed && mode === 'HUMAN_APPROVAL',
      reasons,
    });

  // Effective mode: config may only tighten, except it may loosen HUMAN_APPROVAL→AUTOMATIC for LOW risk.
  let mode: ActionMode = action.mode;
  const configured = policy.actionModes[action.id];
  if (configured && configured !== mode) {
    if (MODE_STRICTNESS[configured] > MODE_STRICTNESS[mode] || action.riskLevel === 'LOW') {
      mode = configured;
      reasons.push(`Mode set to ${configured} by safety policy`);
    } else {
      reasons.push(`Ignored policy override ${configured}: ${action.riskLevel} risk cannot be loosened`);
    }
  }

  if (policy.disabledActions.includes(action.id)) {
    reasons.push('Action is disabled by the safety policy');
    return decide(false, mode);
  }

  if (mode === 'MANUAL_ONLY') {
    reasons.push('MANUAL_ONLY: Phoenix shows the runbook; it never executes this action');
    return decide(false, mode);
  }

  const pre = action.preconditions(ctx);
  if (!pre.ok) {
    reasons.push(`Precondition failed: ${pre.reason}`);
    return decide(false, mode);
  }

  const sameAction = ctx.priorAttempts.filter((a) => a.actionId === action.id);
  if (sameAction.length >= action.maxAttemptsPerIncident) {
    reasons.push(
      `Attempt limit reached (${sameAction.length}/${action.maxAttemptsPerIncident}) for this incident`,
    );
    return decide(false, mode);
  }

  const last = ctx.lastExecutedAt[action.id];
  if (last && action.cooldownMs > 0) {
    const since = ctx.now.getTime() - new Date(last).getTime();
    if (since >= 0 && since < action.cooldownMs) {
      reasons.push(
        `Cooldown active: ran ${Math.round(since / 1000)}s ago (cooldown ${Math.round(action.cooldownMs / 1000)}s)`,
      );
      return decide(false, mode);
    }
  }

  if (mode === 'AUTOMATIC') {
    let demoteReason: string | null = null;
    if (action.riskLevel !== 'LOW') {
      demoteReason = `${action.riskLevel} risk always requires human approval`;
    } else if (ctx.environment === 'prod' && !policy.allowAutomaticInProd) {
      demoteReason = 'Automatic execution is disabled in prod';
    } else if (ctx.environment === 'staging') {
      demoteReason = 'Automatic execution is only allowed in demo/dev';
    } else if (sameAction.filter((a) => a.automatic).length >= DEFAULTS.healing.maxAutoAttempts) {
      demoteReason = 'Automatic attempt already used for this action on this incident';
    } else if (
      ctx.priorAttempts.some((a) => FAILED_STATUSES.has(a.status) || a.verificationPassed === false)
    ) {
      demoteReason = 'A previous recovery attempt failed: no automatic retry, human must decide';
    }
    if (demoteReason) {
      reasons.push(demoteReason);
      mode = 'HUMAN_APPROVAL';
    }
  }
  if (action.riskLevel === 'HIGH' || action.riskLevel === 'CRITICAL') mode = 'HUMAN_APPROVAL';

  reasons.push(
    mode === 'AUTOMATIC'
      ? `${action.riskLevel} risk, allow-listed for automatic execution in ${ctx.environment}`
      : `Requires approval by ${action.requiredRole} or higher`,
  );
  return decide(true, mode);
}

import type { ActionId, InvestigationOutput, MemoryMode } from '@phoenix/shared';
import type { AIService } from '../integrations/ai/aiService';
import { CONFIDENCE_CAP, memoryActionEvidence } from '../integrations/ai/deterministicProvider';
import type { AIRunResult, InvestigationContext } from '../integrations/ai/types';

/**
 * Server-side memory policy applied to every investigation output (LLM or fallback), spec §10:
 * - Memory OFF: no memory influence and confidence capped lower (generic diagnosis).
 * - Memory ON: a FAILED_FIX is negative evidence: an action that only failed before is never recommended.
 */
export function applyMemoryPolicy(
  output: InvestigationOutput,
  ctx: InvestigationContext,
  memoryMode: MemoryMode,
): InvestigationOutput {
  if (memoryMode === 'OFF' || !ctx.memory) {
    return { ...output, confidence: Math.min(output.confidence, CONFIDENCE_CAP.off), memoryInfluence: null };
  }
  const { successes, failures } = memoryActionEvidence(ctx.memory.matches);
  const failedOnly = (id: ActionId) => failures.has(id) && !successes.has(id);
  const allowed = new Set(ctx.allowedActions);
  let recommended = output.recommendedActionId as ActionId | null;
  let confidence = output.confidence;
  const notes: string[] = [];
  if (recommended && failedOnly(recommended)) {
    const replacement =
      [...successes.keys()].find((id) => allowed.has(id)) ??
      (output.alternativeActionIds as ActionId[]).find((id) => !failedOnly(id) && allowed.has(id)) ??
      null;
    notes.push(`${recommended} failed on a similar past incident and was not recommended`);
    recommended = replacement;
    confidence = Math.max(0, confidence - 0.1);
  }
  const alternatives = (output.alternativeActionIds as ActionId[]).filter((id) => id !== recommended && !failedOnly(id));
  if (recommended && successes.has(recommended)) confidence = Math.min(confidence, CONFIDENCE_CAP.on);
  const memoryInfluence =
    [output.memoryInfluence ?? (ctx.memory.matches.length ? `${ctx.memory.matches.length} memories recalled from ${ctx.memory.backend}` : null), ...notes]
      .filter(Boolean)
      .join('. ')
      .slice(0, 500) || null;
  return {
    ...output,
    recommendedActionId: recommended,
    alternativeActionIds: alternatives,
    confidence: Math.round(confidence * 100) / 100,
    memoryInfluence,
  };
}

/** Root cause analysis: AI (with deterministic fallback) + server-side memory policy. */
export class RootCauseEngine {
  constructor(private readonly ai: AIService) {}

  async analyse(ctx: InvestigationContext, memoryMode: MemoryMode): Promise<AIRunResult> {
    const effective: InvestigationContext = memoryMode === 'OFF' ? { ...ctx, memory: null } : ctx;
    const run = await this.ai.investigate(effective);
    return { ...run, output: applyMemoryPolicy(run.output, effective, memoryMode) };
  }
}

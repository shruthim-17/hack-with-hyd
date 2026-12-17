import {
  makeInvestigationOutputSchema,
  type ActionId,
  type AISource,
  type InvestigationOutput,
} from '@phoenix/shared';
import { localRedactor } from './redaction';
import type { EvidenceRepo, Redactor } from './types';

export class OutputValidationError extends Error {
  constructor(
    readonly issues: string,
    /** Raw failed generation reported by the provider, used as context for the repair retry. */
    readonly previous?: string,
  ) {
    super(`AI output invalid: ${issues}`);
    this.name = 'OutputValidationError';
  }
}

/** Extract the first JSON object from model text (strips <think> blocks and markdown fences). */
export function extractJson(text: string): unknown {
  let t = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(t);
  if (fence?.[1]) t = fence[1].trim();
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start < 0 || end <= start) throw new OutputValidationError('no JSON object found');
  try {
    return JSON.parse(t.slice(start, end + 1));
  } catch (e) {
    throw new OutputValidationError(`invalid JSON: ${(e as Error).message.slice(0, 200)}`);
  }
}

export interface ValidationOptions {
  allowedActions: readonly ActionId[];
  source: AISource;
  /** Refs present in the loaded context. */
  knownRefs: Set<string>;
  evidenceRepo?: EvidenceRepo;
  redactor?: Redactor;
}

export interface ValidatedOutput {
  output: InvestigationOutput;
  droppedFacts: number;
}

/** Confidence ceiling from the strength of the surviving, cited evidence (spec §8). */
export function evidenceStrengthCap(output: Pick<InvestigationOutput, 'facts'>): number {
  const facts = output.facts.length;
  const kinds = new Set(output.facts.flatMap((f) => f.evidenceRefs.map((r) => r.split(':')[0])));
  const corroborating = [...kinds].filter((k) => k !== 'memory' && k !== 'incident').length;
  if (facts === 0) return 0.35;
  return Math.min(0.95, 0.45 + 0.08 * Math.min(facts, 4) + 0.06 * Math.min(corroborating, 3));
}

const sanitise = (redactor: Redactor, s: string) => redactor.redact(s).text;

export async function validateInvestigationOutput(
  raw: unknown,
  opts: ValidationOptions,
): Promise<ValidatedOutput> {
  const allowed = opts.allowedActions;
  const candidate =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? { ...(raw as Record<string, unknown>), source: opts.source }
      : raw;
  if (allowed.length === 0 && candidate && typeof candidate === 'object') {
    const c = candidate as Record<string, unknown>;
    if (c.recommendedActionId != null)
      throw new OutputValidationError('recommendedActionId must be null: no actions are permitted');
    if (Array.isArray(c.alternativeActionIds) && c.alternativeActionIds.length)
      throw new OutputValidationError('alternativeActionIds must be empty: no actions are permitted');
  }
  const schema = makeInvestigationOutputSchema(
    (allowed.length ? allowed : ['__none__']) as unknown as readonly [string, ...string[]],
  );
  const parsed = schema.safeParse(candidate);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .slice(0, 12)
      .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('; ');
    throw new OutputValidationError(issues);
  }
  const out = parsed.data as InvestigationOutput;

  // Evidence-ref existence check: drop refs that do not exist; drop facts left without refs.
  const cited = [...new Set(out.facts.flatMap((f) => f.evidenceRefs))];
  const unknown = cited.filter((r) => !opts.knownRefs.has(r));
  const confirmed = unknown.length && opts.evidenceRepo ? await opts.evidenceRepo.existing(unknown) : new Set<string>();
  const exists = (r: string) => opts.knownRefs.has(r) || confirmed.has(r);
  let droppedFacts = 0;
  const facts: InvestigationOutput['facts'] = [];
  for (const f of out.facts) {
    const refs = f.evidenceRefs.filter(exists);
    if (refs.length === 0) droppedFacts++;
    else facts.push({ ...f, evidenceRefs: refs });
  }

  const redactor = opts.redactor ?? localRedactor;
  const recommended = out.recommendedActionId as ActionId | null;
  const output: InvestigationOutput = {
    ...out,
    problem: sanitise(redactor, out.problem),
    affectedService: sanitise(redactor, out.affectedService),
    rootCause: sanitise(redactor, out.rootCause),
    impact: sanitise(redactor, out.impact),
    summary: sanitise(redactor, out.summary),
    memoryInfluence: out.memoryInfluence ? sanitise(redactor, out.memoryInfluence) : null,
    facts: facts.map((f) => ({ ...f, text: sanitise(redactor, f.text) })),
    hypotheses: out.hypotheses.map((h) => ({ ...h, text: sanitise(redactor, h.text) })),
    alternativeActionIds: [...new Set(out.alternativeActionIds)].filter((a) => a !== recommended),
    source: opts.source,
  };
  output.confidence = Math.min(output.confidence, evidenceStrengthCap(output));
  return { output, droppedFacts };
}

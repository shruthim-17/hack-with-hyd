import { DEFAULTS, type AIStatus, type AISource, type MemoryBackend } from '@phoenix/shared';
import { CircuitBreaker, sleepBackoff, withTimeout } from './circuitBreaker';
import { DeterministicProvider } from './deterministicProvider';
import { classifyProviderError } from './errors';
import {
  OutputValidationError,
  extractJson,
  validateInvestigationOutput,
} from './outputValidation';
import { buildInvestigationPrompt, buildRepairMessage } from './promptBuilder';
import { localRedactor } from './redaction';
import {
  AIProviderError,
  realSleep,
  systemClock,
  type AIRunResult,
  type ChatResponse,
  type Clock,
  type EvidenceRepo,
  type InvestigationContext,
  type LLMProvider,
  type Redactor,
  type Sleep,
} from './types';

export interface AIServiceOptions {
  /** Primary LLM (Groq by default). Null/undefined → deterministic only (AI_PROVIDER=fallback). */
  provider?: LLMProvider | null;
  redactor?: Redactor;
  evidenceRepo?: EvidenceRepo;
  timeoutMs?: number;
  maxRetries?: number;
  clock?: Clock;
  sleep?: Sleep;
  breaker?: CircuitBreaker;
  logger?: { warn(obj: object, msg?: string): void };
}

/**
 * One entry point for AI investigation: LLM → Zod validation → one repair retry →
 * deterministic fallback. Never throws for AI failures (spec §8).
 */
export class AIService {
  readonly deterministic = new DeterministicProvider();
  readonly breaker: CircuitBreaker;
  private readonly provider: LLMProvider | null;
  private readonly redactor: Redactor;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly clock: Clock;
  private readonly sleep: Sleep;

  constructor(private readonly opts: AIServiceOptions = {}) {
    this.provider = opts.provider ?? null;
    this.redactor = opts.redactor ?? localRedactor;
    this.timeoutMs = opts.timeoutMs ?? DEFAULTS.ai.timeoutMs;
    this.maxRetries = opts.maxRetries ?? DEFAULTS.ai.maxRetries;
    this.clock = opts.clock ?? systemClock;
    this.sleep = opts.sleep ?? realSleep;
    this.breaker = opts.breaker ?? new CircuitBreaker({ clock: this.clock });
  }

  get providerName(): AISource {
    return this.provider?.name ?? 'fallback';
  }

  async investigate(ctx: InvestigationContext): Promise<AIRunResult> {
    const started = this.clock.now();
    const prompt = buildInvestigationPrompt(ctx, this.redactor);
    const validate = (raw: unknown, source: AISource) =>
      validateInvestigationOutput(raw, {
        allowedActions: ctx.allowedActions,
        source,
        knownRefs: prompt.refs,
        evidenceRepo: this.opts.evidenceRepo,
        redactor: this.redactor,
      });

    let fallbackReason: string | null;
    if (!this.provider) {
      fallbackReason = 'AI provider not configured (AI_PROVIDER=fallback)';
    } else if (!this.breaker.canRequest()) {
      fallbackReason = `${this.provider.name} circuit breaker open`;
    } else {
      const provider = this.provider;
      let tokens: ChatResponse['tokens'] = null;
      let repaired = false;
      try {
        let res: ChatResponse | null = null;
        let validated;
        try {
          res = await this.callWithRetry(provider, { system: prompt.system, user: prompt.user });
          tokens = res.tokens;
          validated = await validate(extractJson(res.text), provider.name);
        } catch (err) {
          if (!(err instanceof OutputValidationError)) throw err;
          // Invalid JSON, schema mismatch, disallowed action, or Groq tool_use_failed/json_validate_failed.
          repaired = true;
          const previous = res?.text ?? err.previous ?? '';
          res = await this.callWithRetry(provider, {
            system: prompt.system,
            user: prompt.user,
            repair: { previous, issues: buildRepairMessage(err.issues) },
          });
          tokens = sumTokens(tokens, res.tokens);
          validated = await validate(extractJson(res.text), provider.name);
        }
        return {
          output: validated.output,
          provider: provider.name,
          model: res.model,
          latencyMs: this.clock.now() - started,
          tokens,
          droppedFacts: validated.droppedFacts,
          suspiciousLines: prompt.suspiciousLines,
          fallbackReason: null,
          repaired,
        };
      } catch (err) {
        fallbackReason = describeFailure(provider.name, err, repaired);
        this.opts.logger?.warn(
          { provider: provider.name, reason: fallbackReason },
          'AI provider failed; using deterministic fallback',
        );
      }
    }

    const det = this.deterministic.investigate(ctx);
    const validated = await validate(det, 'fallback');
    // Deterministic confidence is already rule-calibrated from signature matches; keep it.
    validated.output.confidence = det.confidence;
    return {
      output: validated.output,
      provider: 'fallback',
      model: this.deterministic.model,
      latencyMs: this.clock.now() - started,
      tokens: null,
      droppedFacts: validated.droppedFacts,
      suspiciousLines: prompt.suspiciousLines,
      fallbackReason,
      repaired: false,
    };
  }

  /** Calls the provider with a 15s timeout, retries transient errors with backoff, feeds the breaker. */
  private async callWithRetry(
    provider: LLMProvider,
    req: Parameters<LLMProvider['complete']>[0],
  ): Promise<ChatResponse> {
    let attempt = 0;
    for (;;) {
      if (!this.breaker.canRequest())
        throw new AIProviderError('circuit_open', `${provider.name} circuit open`);
      try {
        const res = await withTimeout(
          this.timeoutMs,
          (signal) => provider.complete(req, signal),
          `${provider.name} request`,
        );
        this.breaker.recordSuccess();
        return res;
      } catch (err) {
        const e = classifyProviderError(err);
        if (e.kind === 'invalid_output') {
          // The service answered; the generation was bad → repair path, not an outage.
          this.breaker.recordSuccess();
          throw new OutputValidationError(
            e.failedGeneration ? `provider rejected generation: ${e.message}` : e.message,
            e.failedGeneration,
          );
        }
        if (e.kind === 'auth') this.breaker.trip();
        else this.breaker.recordFailure();
        if (e.kind === 'transient' && attempt < this.maxRetries) {
          await sleepBackoff(this.sleep, attempt);
          attempt++;
          continue;
        }
        throw e;
      }
    }
  }

  status(memory: {
    backend: MemoryBackend;
    hindsightReachable: boolean;
    embeddingProvider: string;
    vectorSearch: boolean;
  }): AIStatus {
    const live = Boolean(this.provider) && this.breaker.state !== 'OPEN';
    return {
      provider: this.providerName,
      mode: live ? 'LIVE' : 'FALLBACK',
      model: this.provider?.model ?? null,
      circuit: this.breaker.state,
      embeddingProvider: memory.embeddingProvider,
      vectorSearch: memory.vectorSearch,
      memoryBackend: memory.backend,
      hindsightReachable: memory.hindsightReachable,
    };
  }
}

function sumTokens(a: ChatResponse['tokens'], b: ChatResponse['tokens']): ChatResponse['tokens'] {
  if (!a) return b;
  if (!b) return a;
  return { input: a.input + b.input, output: a.output + b.output };
}

function describeFailure(provider: string, err: unknown, repaired: boolean): string {
  if (err instanceof OutputValidationError) {
    return `${provider} output invalid${repaired ? ' after repair retry' : ''}: ${err.issues.slice(0, 200)}`;
  }
  const e = classifyProviderError(err);
  return `${provider} ${e.kind}: ${e.message.slice(0, 200)}`;
}

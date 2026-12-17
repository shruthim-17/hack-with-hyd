import { DEFAULTS } from '@phoenix/shared';
import type { Env } from '../../config/env';
import { effectiveAiProvider } from '../../config/env';
import { AIService, type AIServiceOptions } from './aiService';
import { GeminiProvider } from './geminiProvider';
import { GroqProvider, OpenAIProvider } from './openAICompatibleProvider';
import type { LLMProvider } from './types';

/** Builds the configured LLM provider; null means deterministic-only (offline). */
export function createLLMProvider(env: Env): LLMProvider | null {
  const mode = effectiveAiProvider(env);
  const timeoutMs = DEFAULTS.ai.timeoutMs;
  if (mode === 'groq' && env.GROQ_API_KEY)
    return GroqProvider.create({
      apiKey: env.GROQ_API_KEY,
      baseURL: env.GROQ_BASE_URL,
      model: env.GROQ_MODEL,
      alternateModel: env.GROQ_ALT_MODEL,
      timeoutMs,
    });
  if (mode === 'gemini' && env.GEMINI_API_KEY)
    return GeminiProvider.create({ apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL });
  if (mode === 'openai' && env.OPENAI_API_KEY)
    return OpenAIProvider.create({ apiKey: env.OPENAI_API_KEY, model: env.OPENAI_MODEL, timeoutMs });
  return null;
}

export function createAIService(env: Env, opts: Omit<AIServiceOptions, 'provider'> = {}): AIService {
  return new AIService({ ...opts, provider: createLLMProvider(env) });
}

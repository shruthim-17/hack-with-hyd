import OpenAI from 'openai';
import { GROQ_MODELS } from '@phoenix/shared';
import { classifyProviderError } from './errors';
import type { ChatRequest, ChatResponse, LLMProvider } from './types';

/** Minimal structural port of the `openai` SDK client (lets tests inject a fake, no network). */
export interface ChatCompletionsClient {
  chat: {
    completions: {
      create(
        body: {
          model: string;
          messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
          temperature?: number;
          response_format?: { type: 'json_object' };
          max_completion_tokens?: number;
        },
        options?: { signal?: AbortSignal },
      ): Promise<{
        choices: Array<{ message?: { content?: string | null } | null }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
        model?: string;
      }>;
    };
  };
}

export function buildMessages(req: ChatRequest) {
  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    { role: 'system', content: req.system },
    { role: 'user', content: req.user },
  ];
  if (req.repair) {
    messages.push({ role: 'assistant', content: req.repair.previous.slice(0, 8000) });
    messages.push({ role: 'user', content: req.repair.issues });
  }
  return messages;
}

abstract class OpenAICompatibleProvider implements LLMProvider {
  abstract readonly name: 'groq' | 'openai';
  private activeModel: string;

  constructor(
    protected readonly client: ChatCompletionsClient,
    readonly primaryModel: string,
    readonly alternateModel: string | null,
  ) {
    this.activeModel = primaryModel;
  }

  get model(): string {
    return this.activeModel;
  }

  async complete(req: ChatRequest, signal: AbortSignal): Promise<ChatResponse> {
    try {
      return await this.call(this.activeModel, req, signal);
    } catch (err) {
      const e = classifyProviderError(err);
      // Model unavailable/decommissioned → switch to the alternate model once.
      if (e.kind === 'model_error' && this.alternateModel && this.activeModel !== this.alternateModel) {
        this.activeModel = this.alternateModel;
        try {
          return await this.call(this.activeModel, req, signal);
        } catch (err2) {
          throw classifyProviderError(err2);
        }
      }
      throw e;
    }
  }

  private async call(model: string, req: ChatRequest, signal: AbortSignal): Promise<ChatResponse> {
    const res = await this.client.chat.completions.create(
      {
        model,
        messages: buildMessages(req),
        temperature: 0.1,
        response_format: { type: 'json_object' },
        max_completion_tokens: 4096,
      },
      { signal },
    );
    const text = res.choices[0]?.message?.content ?? '';
    return {
      text,
      model: res.model ?? model,
      tokens: res.usage
        ? { input: res.usage.prompt_tokens ?? 0, output: res.usage.completion_tokens ?? 0 }
        : null,
    };
  }
}

/** Primary LLM: Groq's OpenAI-compatible API (gpt-oss-120b, alternate qwen3-32b). */
export class GroqProvider extends OpenAICompatibleProvider {
  readonly name = 'groq' as const;
  constructor(
    client: ChatCompletionsClient,
    model: string = GROQ_MODELS.primary,
    alternateModel: string | null = GROQ_MODELS.alternate,
  ) {
    super(client, model, alternateModel);
  }
  static create(opts: { apiKey: string; baseURL: string; model: string; alternateModel: string; timeoutMs: number }): GroqProvider {
    const client = new OpenAI({ apiKey: opts.apiKey, baseURL: opts.baseURL, maxRetries: 0, timeout: opts.timeoutMs });
    return new GroqProvider(client as unknown as ChatCompletionsClient, opts.model, opts.alternateModel);
  }
}

export class OpenAIProvider extends OpenAICompatibleProvider {
  readonly name = 'openai' as const;
  constructor(client: ChatCompletionsClient, model: string) {
    super(client, model, null);
  }
  static create(opts: { apiKey: string; model: string; timeoutMs: number }): OpenAIProvider {
    const client = new OpenAI({ apiKey: opts.apiKey, maxRetries: 0, timeout: opts.timeoutMs });
    return new OpenAIProvider(client as unknown as ChatCompletionsClient, opts.model);
  }
}

import { GoogleGenAI } from '@google/genai';
import { classifyProviderError } from './errors';
import type { ChatRequest, ChatResponse, LLMProvider } from './types';

/** Minimal structural port of `@google/genai` (tests inject a fake). */
export interface GeminiClient {
  models: {
    generateContent(params: {
      model: string;
      contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }>;
      config?: {
        systemInstruction?: string;
        responseMimeType?: string;
        temperature?: number;
        abortSignal?: AbortSignal;
      };
    }): Promise<{
      text?: string | undefined;
      usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
    }>;
  };
}

export class GeminiProvider implements LLMProvider {
  readonly name = 'gemini' as const;
  constructor(
    private readonly client: GeminiClient,
    readonly model: string,
  ) {}

  static create(opts: { apiKey: string; model: string }): GeminiProvider {
    const client = new GoogleGenAI({ apiKey: opts.apiKey });
    return new GeminiProvider(client as unknown as GeminiClient, opts.model);
  }

  async complete(req: ChatRequest, signal: AbortSignal): Promise<ChatResponse> {
    const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [
      { role: 'user', parts: [{ text: req.user }] },
    ];
    if (req.repair) {
      contents.push({ role: 'model', parts: [{ text: req.repair.previous.slice(0, 8000) }] });
      contents.push({ role: 'user', parts: [{ text: req.repair.issues }] });
    }
    try {
      const res = await this.client.models.generateContent({
        model: this.model,
        contents,
        config: {
          systemInstruction: req.system,
          responseMimeType: 'application/json',
          temperature: 0.1,
          abortSignal: signal,
        },
      });
      return {
        text: res.text ?? '',
        model: this.model,
        tokens: res.usageMetadata
          ? { input: res.usageMetadata.promptTokenCount ?? 0, output: res.usageMetadata.candidatesTokenCount ?? 0 }
          : null,
      };
    } catch (err) {
      throw classifyProviderError(err);
    }
  }
}

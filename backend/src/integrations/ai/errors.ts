import { AIProviderError, type AIErrorKind } from './types';

interface ErrorLike {
  name?: unknown;
  status?: unknown;
  code?: unknown;
  message?: unknown;
  error?: unknown;
}

const REPAIRABLE_CODES = new Set(['tool_use_failed', 'json_validate_failed', 'output_parse_failed']);
const MODEL_CODES = new Set(['model_not_found', 'model_decommissioned', 'model_not_active', 'model_terminated']);

/** Map an SDK/HTTP error (OpenAI-compatible, Groq, Gemini) to an AIProviderError. Never includes secrets. */
export function classifyProviderError(err: unknown): AIProviderError {
  if (err instanceof AIProviderError) return err;
  const e = (err ?? {}) as ErrorLike;
  const body = (e.error && typeof e.error === 'object' ? e.error : {}) as Record<string, unknown>;
  const nested = (body.error && typeof body.error === 'object' ? body.error : body) as Record<string, unknown>;
  const code = String(e.code ?? nested.code ?? '');
  const status = typeof e.status === 'number' ? e.status : undefined;
  const name = String(e.name ?? '');
  const message = typeof e.message === 'string' ? e.message : 'provider error';
  const failed = typeof nested.failed_generation === 'string' ? nested.failed_generation : undefined;
  let kind: AIErrorKind = 'unknown';
  if (REPAIRABLE_CODES.has(code)) kind = 'invalid_output';
  else if (MODEL_CODES.has(code) || status === 404 || /model .*(not found|does not exist|decommissioned)/i.test(message)) kind = 'model_error';
  else if (status === 401 || status === 403) kind = 'auth';
  else if (name.includes('Timeout') || /timed? ?out/i.test(message)) kind = 'timeout';
  else if (status === 429 || (status !== undefined && status >= 500) || name.includes('Connection') || /ECONN|ENOTFOUND|fetch failed|network/i.test(message)) kind = 'transient';
  else if (status === 400) kind = 'invalid_output';
  // Strip anything that looks like a key from the message before it is logged or stored.
  const safe = message.replace(/\b(sk|gsk|AIza)[-_A-Za-z0-9]{8,}/g, '[REDACTED:api_key]').slice(0, 300);
  return new AIProviderError(kind, `${kind}: ${safe}`, failed);
}

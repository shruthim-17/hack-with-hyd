import type { ActionHandler } from '../types';

export const RETRY_API_MAX_TRIES = 4;
export const RETRY_API_BASE_DELAY_MS = 1_000;
export const RETRY_API_MAX_DELAY_MS = 8_000;

/** Exponential backoff with full jitter, capped at 8s (spec §11.1). */
export const retryDelayMs = (tryIndex: number, random: () => number): number => {
  const exp = Math.min(RETRY_API_MAX_DELAY_MS, RETRY_API_BASE_DELAY_MS * 2 ** tryIndex);
  return Math.round(exp / 2 + (exp / 2) * random());
};

/**
 * Transient API failure: re-check the service with bounded backoff (max 4 tries) until it reports
 * healthy. Read-only against the demo app; it never changes state.
 */
export const retryApiHandler: ActionHandler = async (ctx, signal) => {
  let lastError = 'service still unhealthy';
  for (let i = 0; i < RETRY_API_MAX_TRIES; i++) {
    if (signal.aborted) throw new Error('Retry aborted');
    try {
      const state = await ctx.control.getState(ctx.applicationId, signal);
      if (state.healthy) {
        return { message: `Service recovered after ${i + 1} tr${i === 0 ? 'y' : 'ies'}`, details: { tries: i + 1 } };
      }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    if (i < RETRY_API_MAX_TRIES - 1) await ctx.sleep(retryDelayMs(i, ctx.random), signal);
  }
  throw new Error(`Retry exhausted after ${RETRY_API_MAX_TRIES} tries: ${lastError}`);
};

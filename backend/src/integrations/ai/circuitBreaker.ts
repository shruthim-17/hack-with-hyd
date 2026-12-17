import { AIProviderError, systemClock, type Clock, type Sleep } from './types';

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

/** Classic per-provider circuit breaker. */
export class CircuitBreaker {
  private failures = 0;
  private openedAt = 0;
  private stateValue: CircuitState = 'CLOSED';

  constructor(
    private readonly opts: { failureThreshold?: number; cooldownMs?: number; clock?: Clock } = {},
  ) {}

  private get threshold(): number {
    return this.opts.failureThreshold ?? 3;
  }
  private get cooldown(): number {
    return this.opts.cooldownMs ?? 30_000;
  }
  private get clock(): Clock {
    return this.opts.clock ?? systemClock;
  }

  get state(): CircuitState {
    if (this.stateValue === 'OPEN' && this.clock.now() - this.openedAt >= this.cooldown) {
      this.stateValue = 'HALF_OPEN';
    }
    return this.stateValue;
  }

  canRequest(): boolean {
    return this.state !== 'OPEN';
  }

  recordSuccess(): void {
    this.failures = 0;
    this.stateValue = 'CLOSED';
  }

  recordFailure(): void {
    this.failures++;
    if (this.stateValue === 'HALF_OPEN' || this.failures >= this.threshold) {
      this.stateValue = 'OPEN';
      this.openedAt = this.clock.now();
    }
  }

  /** Force-open (e.g. on auth failure: retrying will not help). */
  trip(): void {
    this.stateValue = 'OPEN';
    this.openedAt = this.clock.now();
  }
}

/** Run `fn` with an AbortSignal that fires after `ms`; rejects with a timeout error. */
export async function withTimeout<T>(
  ms: number,
  fn: (signal: AbortSignal) => Promise<T>,
  label = 'operation',
): Promise<T> {
  const ctrl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      ctrl.abort();
      reject(new AIProviderError('timeout', `${label} timed out after ${ms}ms`));
    }, ms);
  });
  try {
    return await Promise.race([fn(ctrl.signal), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function backoffMs(attempt: number, baseMs = 250, maxMs = 4_000): number {
  return Math.min(maxMs, baseMs * 2 ** attempt);
}

export async function sleepBackoff(sleep: Sleep, attempt: number, baseMs?: number): Promise<void> {
  await sleep(backoffMs(attempt, baseMs));
}

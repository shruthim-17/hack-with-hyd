import { randomUUID } from 'node:crypto';
import type { Logger } from '../middleware/logger';
import { redactText } from '../security/redact';
import { claimNext, complete, fail, heartbeat, type QueuedJob } from './queue';

export type JobHandler = (job: QueuedJob, ctx: { signal: AbortSignal }) => Promise<unknown>;

export interface WorkerOptions {
  handlers: Record<string, JobHandler>;
  pollMs?: number;
  leaseMs?: number;
  concurrency?: number;
  logger?: Logger;
  workerId?: string;
}

export interface Worker {
  start(): void;
  /** Stops polling and waits for in-flight jobs (graceful shutdown drains jobs). */
  stop(timeoutMs?: number): Promise<void>;
  /** Runs one claim/execute cycle (used by tests and on-demand kicks). */
  tick(): Promise<boolean>;
  readonly running: boolean;
}

export function createWorker(opts: WorkerOptions): Worker {
  const workerId = opts.workerId ?? `worker-${randomUUID().slice(0, 8)}`;
  const pollMs = opts.pollMs ?? 500;
  const leaseMs = opts.leaseMs ?? 60_000;
  const concurrency = Math.max(1, opts.concurrency ?? 2);
  const types = Object.keys(opts.handlers);
  const inFlight = new Set<Promise<void>>();
  const abort = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  let running = false;

  async function execute(job: QueuedJob): Promise<void> {
    const handler = opts.handlers[job.type];
    const beat = setInterval(() => void heartbeat(job.id, workerId, leaseMs).catch(() => undefined), Math.max(1000, leaseMs / 3));
    beat.unref();
    try {
      if (!handler) throw new Error(`No handler for job type ${job.type}`);
      const result = await handler(job, { signal: abort.signal });
      await complete(job.id, workerId, result ?? null);
    } catch (e) {
      const message = redactText((e as Error)?.message ?? String(e));
      const outcome = await fail(job, workerId, message);
      opts.logger?.warn({ jobId: job.id, type: job.type, attempt: job.attempts, outcome }, 'job failed');
    } finally {
      clearInterval(beat);
    }
  }

  async function tick(): Promise<boolean> {
    if (types.length === 0 || inFlight.size >= concurrency) return false;
    const job = await claimNext(workerId, types, leaseMs);
    if (!job) return false;
    const p = execute(job).finally(() => inFlight.delete(p));
    inFlight.add(p);
    await p;
    return true;
  }

  function loop(): void {
    if (!running) return;
    const slots = concurrency - inFlight.size;
    const claims: Promise<boolean>[] = [];
    for (let i = 0; i < slots; i++) claims.push(tick().catch(() => false));
    void Promise.all(claims).finally(() => {
      if (running) timer = setTimeout(loop, pollMs);
    });
  }

  return {
    start() {
      if (running) return;
      running = true;
      loop();
    },
    async stop(timeoutMs = 10_000) {
      running = false;
      if (timer) clearTimeout(timer);
      const drained = Promise.all([...inFlight]);
      const timeout = new Promise<void>((r) => setTimeout(r, timeoutMs).unref());
      await Promise.race([drained, timeout]);
      abort.abort();
    },
    tick,
    get running() {
      return running;
    },
  };
}

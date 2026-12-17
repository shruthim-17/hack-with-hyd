/**
 * Durable Mongo-backed job queue (spec §3.2, §18). Jobs are claimed with an atomic
 * findOneAndUpdate lease; a crashed worker's lease expires and the job is reclaimed.
 * Idempotency keys make enqueue safe to repeat (duplicate events never create duplicate jobs).
 */
import { type Types } from 'mongoose';
import { JobModel, type JobAttrs } from '../models/system';

export interface EnqueueOptions {
  idempotencyKey?: string;
  runAt?: Date;
  maxAttempts?: number;
}

export interface QueuedJob<P = Record<string, unknown>> {
  id: string;
  type: string;
  payload: P;
  attempts: number;
  maxAttempts: number;
  idempotencyKey: string | null;
}

function toJob<P>(doc: JobAttrs & { _id: Types.ObjectId }): QueuedJob<P> {
  return {
    id: String(doc._id),
    type: doc.type,
    payload: doc.payload as P,
    attempts: doc.attempts,
    maxAttempts: doc.maxAttempts,
    idempotencyKey: doc.idempotencyKey ?? null,
  };
}

/** Enqueues a job. With an idempotency key, repeated calls return the existing job. */
export async function enqueue<P extends Record<string, unknown>>(
  type: string,
  payload: P,
  opts: EnqueueOptions = {},
): Promise<{ id: string; created: boolean }> {
  const base = {
    type,
    payload,
    status: 'queued' as const,
    attempts: 0,
    maxAttempts: opts.maxAttempts ?? 3,
    runAt: opts.runAt ?? new Date(),
  };
  if (!opts.idempotencyKey) {
    const doc = await JobModel.create(base);
    return { id: String(doc._id), created: true };
  }
  try {
    const doc = await JobModel.create({ ...base, idempotencyKey: opts.idempotencyKey });
    return { id: String(doc._id), created: true };
  } catch (e) {
    if ((e as { code?: number }).code === 11000) {
      const existing = await JobModel.findOne({ idempotencyKey: opts.idempotencyKey }).lean();
      if (existing) return { id: String(existing._id), created: false };
    }
    throw e;
  }
}

/** Atomically leases the next due job of the given types. */
export async function claimNext(
  workerId: string,
  types: readonly string[],
  leaseMs: number,
  now: Date = new Date(),
): Promise<QueuedJob | null> {
  const doc = await JobModel.findOneAndUpdate(
    {
      type: { $in: types },
      runAt: { $lte: now },
      $or: [{ status: 'queued' }, { status: 'running', lockedUntil: { $lt: now } }],
    },
    {
      $set: {
        status: 'running',
        lockedBy: workerId,
        lockedUntil: new Date(now.getTime() + leaseMs),
      },
      $inc: { attempts: 1 },
    },
    { sort: { runAt: 1, _id: 1 }, returnDocument: 'after' },
  ).lean();
  return doc ? toJob(doc as JobAttrs & { _id: Types.ObjectId }) : null;
}

/** Extends a running job's lease (long handlers). */
export async function heartbeat(
  jobId: string,
  workerId: string,
  leaseMs: number,
): Promise<boolean> {
  const res = await JobModel.updateOne(
    { _id: jobId, status: 'running', lockedBy: workerId },
    { $set: { lockedUntil: new Date(Date.now() + leaseMs) } },
  );
  return res.modifiedCount === 1;
}

export async function complete(
  jobId: string,
  workerId: string,
  result: unknown = null,
): Promise<void> {
  await JobModel.updateOne(
    { _id: jobId, lockedBy: workerId },
    {
      $set: {
        status: 'succeeded',
        result,
        lockedBy: null,
        lockedUntil: null,
        finishedAt: new Date(),
        lastError: null,
      },
    },
  );
}

/** Exponential backoff with jitter: 1s, 2s, 4s… capped at 60s. */
export function backoffMs(attempt: number): number {
  const base = Math.min(60_000, 1000 * 2 ** Math.max(0, attempt - 1));
  return Math.round(base * (0.8 + Math.random() * 0.4));
}

/** Records a failure; requeues with backoff or marks the job `dead` after maxAttempts. */
export async function fail(
  job: QueuedJob,
  workerId: string,
  error: string,
): Promise<'retry' | 'dead'> {
  const dead = job.attempts >= job.maxAttempts;
  await JobModel.updateOne(
    { _id: job.id, lockedBy: workerId },
    {
      $set: {
        status: dead ? 'dead' : 'queued',
        lastError: error.slice(0, 1000),
        lockedBy: null,
        lockedUntil: null,
        runAt: new Date(Date.now() + (dead ? 0 : backoffMs(job.attempts))),
        finishedAt: dead ? new Date() : null,
      },
    },
  );
  return dead ? 'dead' : 'retry';
}

export async function queueStats(): Promise<Record<string, number>> {
  const rows = await JobModel.aggregate<{ _id: string; n: number }>([
    { $group: { _id: '$status', n: { $sum: 1 } } },
  ]);
  return Object.fromEntries(rows.map((r) => [r._id, r.n]));
}

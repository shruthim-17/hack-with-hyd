import pino, { type Logger } from 'pino';

export type LogLevelName = 'debug' | 'info' | 'warn' | 'error' | 'fatal';

/** A collected log line, shaped like `logEventSchema` minus `applicationId` (Phoenix adds it). */
export interface CollectedLog {
  seq: number;
  service: string;
  level: LogLevelName;
  message: string;
  context?: Record<string, unknown>;
  timestamp: string;
}

const LEVELS: Record<number, LogLevelName> = {
  10: 'debug',
  20: 'debug',
  30: 'info',
  40: 'warn',
  50: 'error',
  60: 'fatal',
};
const OMIT = new Set(['level', 'time', 'msg', 'pid', 'hostname', 'service', 'v']);

/** Bounded in-memory buffer of recent structured log lines, served via GET /control/logs. */
export class LogBuffer {
  private readonly lines: CollectedLog[] = [];
  private seq = 0;

  constructor(private readonly capacity = 2000) {}

  push(line: Omit<CollectedLog, 'seq'>): void {
    this.seq += 1;
    this.lines.push({ ...line, seq: this.seq });
    if (this.lines.length > this.capacity) this.lines.splice(0, this.lines.length - this.capacity);
  }

  since(sinceIso: string | undefined, limit = 500): CollectedLog[] {
    const t = sinceIso ? Date.parse(sinceIso) : Number.NaN;
    const filtered = Number.isNaN(t)
      ? this.lines
      : this.lines.filter((l) => Date.parse(l.timestamp) > t);
    return filtered.slice(-limit);
  }

  clear(): void {
    this.lines.length = 0;
  }
}

export function createLogger(opts: {
  service: string;
  buffer: LogBuffer;
  stdout: boolean;
  level?: string;
}): Logger {
  const destination = {
    write(chunk: string): void {
      if (opts.stdout) process.stdout.write(chunk);
      try {
        const rec = JSON.parse(chunk) as Record<string, unknown>;
        const context: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(rec)) if (!OMIT.has(k)) context[k] = v;
        opts.buffer.push({
          service: opts.service,
          level: LEVELS[Number(rec.level)] ?? 'info',
          message: String(rec.msg ?? ''),
          ...(Object.keys(context).length > 0 ? { context } : {}),
          timestamp: new Date(Number(rec.time ?? Date.now())).toISOString(),
        });
      } catch {
        // Non-JSON chunk; nothing to collect.
      }
    },
  };
  return pino(
    { level: opts.level ?? 'info', base: { service: opts.service }, timestamp: pino.stdTimeFunctions.epochTime },
    destination,
  );
}

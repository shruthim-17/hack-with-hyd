import { z } from 'zod';
import { LOG_LEVELS, demoStateSchema, logEventSchema, type DemoState, type LogEvent } from '@phoenix/shared';

/**
 * Pull-path collector for the ShopNest demo app's signed control endpoints:
 * GET /control/logs?since=, GET /control/deployments, GET /control/state.
 * Signing + HTTP are injected (`ControlTransport`) — the lead wires backend-core's HMAC signer
 * (canonical `${ts}.${nonce}.${METHOD}.${path}.${sha256(body)}`, path includes the query string).
 */
export interface ControlTransport {
  request(method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; body: unknown }>;
}

const remoteLogSchema = z.object({
  level: z.string(),
  message: z.string(),
  context: z.record(z.string(), z.unknown()).optional(),
  timestamp: z.string(),
  service: z.string().optional(),
});
const logsResponseSchema = z.object({ logs: z.array(remoteLogSchema).max(5000) });

export const remoteDeploymentSchema = z.object({
  version: z.string().min(1).max(64),
  previousVersion: z.string().max(64).nullable(),
  status: z.enum(['SUCCEEDED', 'FAILED', 'ROLLED_BACK']),
  notes: z.string().max(1000),
  deployedAt: z.iso.datetime({ offset: true }),
});
export type RemoteDeployment = z.infer<typeof remoteDeploymentSchema>;
const deploymentsResponseSchema = z.object({ deployments: z.array(remoteDeploymentSchema).max(500) });

const MAX_MESSAGE = 8192;
const levelOf = (l: string): LogEvent['level'] =>
  (LOG_LEVELS as readonly string[]).includes(l) ? (l as LogEvent['level']) : l === 'trace' ? 'debug' : 'info';

export class ShopNestCollector {
  private cursor: string | undefined;

  constructor(
    private readonly transport: ControlTransport,
    private readonly app: { id: string; name: string },
  ) {}

  /** Fetch logs newer than the last cursor; returns schema-valid LogEvents (not yet redacted). */
  async pollLogs(): Promise<LogEvent[]> {
    const path = this.cursor
      ? `/control/logs?since=${encodeURIComponent(this.cursor)}&limit=500`
      : '/control/logs?limit=500';
    const res = await this.transport.request('GET', path);
    if (res.status !== 200) throw new Error(`control/logs returned ${res.status}`);
    const parsed = logsResponseSchema.parse(res.body);
    const out: LogEvent[] = [];
    for (const l of parsed.logs) {
      const ev = logEventSchema.safeParse({
        applicationId: this.app.id,
        service: this.app.name,
        level: levelOf(l.level),
        message: l.message.slice(0, MAX_MESSAGE),
        ...(l.context ? { context: l.context } : {}),
        timestamp: l.timestamp,
      });
      if (ev.success) out.push(ev.data);
      if (!this.cursor || l.timestamp > this.cursor) this.cursor = l.timestamp;
    }
    return out;
  }

  async fetchDeployments(): Promise<RemoteDeployment[]> {
    const res = await this.transport.request('GET', '/control/deployments');
    if (res.status !== 200) throw new Error(`control/deployments returned ${res.status}`);
    return deploymentsResponseSchema.parse(res.body).deployments;
  }

  async fetchState(): Promise<DemoState> {
    const res = await this.transport.request('GET', '/control/state');
    if (res.status !== 200) throw new Error(`control/state returned ${res.status}`);
    return demoStateSchema.parse(res.body);
  }
}

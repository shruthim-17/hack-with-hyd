import { expect, type APIRequestContext } from '@playwright/test';

export const API = (process.env.BACKEND_URL ?? 'http://localhost:4000') + '/api';
export const SEED_PASSWORD = process.env.SEED_PASSWORD ?? 'Phoenix-Demo-2026!';

export interface Incident {
  id: string;
  number: string;
  status: string;
  applicationName: string;
  investigation: {
    confidence: number;
    recommendedActionId: string | null;
    memoryInfluence: string | null;
    memoryMode?: string;
    memories?: unknown[];
  } | null;
}

/** Action cooldown: COOLDOWN_SECONDS (5 s by default in DEMO_MODE/test) plus a small margin. */
const ROLLBACK_COOLDOWN_MS = (Number(process.env.COOLDOWN_SECONDS ?? 5) + 1) * 1000;
let lastRollbackAt = 0;

export class Api {
  constructor(
    private readonly req: APIRequestContext,
    private token = '',
  ) {}

  async login(email: string): Promise<void> {
    const res = await this.req.post(`${API}/auth/login`, {
      data: { email, password: SEED_PASSWORD },
    });
    expect(res.ok(), `login ${email}`).toBeTruthy();
    this.token = ((await res.json()) as { accessToken: string }).accessToken;
  }

  async call<T>(method: string, path: string, data?: unknown): Promise<T> {
    const res = await this.req.fetch(`${API}${path}`, {
      method,
      data,
      headers: { authorization: `Bearer ${this.token}` },
    });
    const body = (await res.json().catch(() => ({}))) as T & { message?: string };
    if (!res.ok()) throw new Error(`${method} ${path} -> ${res.status()} ${body.message ?? ''}`);
    return body;
  }

  async poll<T>(what: string, fn: () => Promise<T | null | undefined>, ms = 120_000): Promise<T> {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const v = await fn();
      if (v) return v;
      await new Promise((r) => setTimeout(r, 1000));
    }
    throw new Error(`timed out waiting for ${what}`);
  }

  async setMemory(mode: 'ON' | 'OFF'): Promise<void> {
    await this.call('PUT', '/ai/memory-mode', { memoryMode: mode });
  }

  /** Trigger a failed deploy and return the new incident once it exists. */
  async trigger(stubborn = false): Promise<Incident> {
    const before = new Set(
      (await this.call<{ items: Incident[] }>('GET', '/incidents?limit=100')).items.map(
        (i) => i.id,
      ),
    );
    // Detection keeps a short in-memory "pending" window per fingerprint after a prior run,
    // so a trigger fired right after another incident can be suppressed: retry a few times.
    for (let attempt = 0; attempt < 3; attempt++) {
      await this.call('POST', '/simulation/trigger', { scenario: 'FAILED_DEPLOYMENT', stubborn });
      try {
        return await this.poll(
          'new incident',
          async () =>
            (await this.call<{ items: Incident[] }>('GET', '/incidents?limit=20')).items.find(
              (i) => !before.has(i.id),
            ),
          45_000,
        );
      } catch {
        // retry
      }
    }
    throw new Error('no incident created after 3 triggers');
  }

  async waitStatus(id: string, statuses: string[], ms = 120_000): Promise<Incident> {
    return this.poll(
      `incident ${id} in ${statuses.join('/')}`,
      async () => {
        const i = await this.call<Incident>('GET', `/incidents/${id}`);
        return statuses.includes(i.status) ? i : null;
      },
      ms,
    );
  }

  async approvePending(incidentId: string): Promise<void> {
    const list = await this.call<{ items: Array<{ id: string }> }>(
      'GET',
      `/approvals?status=PENDING&incidentId=${incidentId}`,
    );
    const approval = list.items[0];
    if (!approval) throw new Error('no pending approval');
    await this.call('POST', `/approvals/${approval.id}/approve`, { note: 'e2e' });
  }

  /** Full demo path: trigger, wait for approval, approve, wait for final state. */
  async runDemo(stubborn = false): Promise<{ awaiting: Incident; final: Incident }> {
    const wait = lastRollbackAt + ROLLBACK_COOLDOWN_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    const inc = await this.trigger(stubborn);
    const awaiting = await this.waitStatus(inc.id, ['AWAITING_APPROVAL', 'RESOLVED', 'ESCALATED']);
    if (awaiting.status === 'AWAITING_APPROVAL') {
      await this.approvePending(inc.id);
      lastRollbackAt = Date.now();
    }
    const final = await this.waitStatus(inc.id, ['RESOLVED', 'ESCALATED', 'CLOSED'], 180_000);
    return { awaiting, final };
  }
}

export async function withAdmin(
  request: APIRequestContext,
  fn: (admin: Api) => Promise<void>,
): Promise<void> {
  const admin = new Api(request);
  await admin.login('admin@phoenix.local');
  await fn(admin);
}

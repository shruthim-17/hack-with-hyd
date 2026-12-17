/**
 * Headless rehearsal of the demo script (spec §26) against a running backend:
 * login → trigger failed deploy → incident → AWAITING_APPROVAL → approve → RESOLVED.
 * Usage: npm run demo:run [-- --stubborn] [-- --memory=OFF]
 */
import '../src/config/loadEnv';

const base = (process.env.BACKEND_URL ?? 'http://localhost:4000') + '/api';
const stubborn = process.argv.includes('--stubborn');
const memoryArg = process.argv
  .find((a) => a.startsWith('--memory='))
  ?.split('=')[1]
  ?.toUpperCase();
const password = process.env.SEED_PASSWORD ?? 'Phoenix-Demo-2026!';
const t0 = Date.now();
const at = () => `${((Date.now() - t0) / 1000).toFixed(1).padStart(5)}s`;
let token = '';

async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(base + path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as T & { message?: string };
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${json.message ?? ''}`);
  return json;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor<T>(
  what: string,
  fn: () => Promise<T | null | undefined>,
  timeoutMs = 120_000,
): Promise<T> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(1000);
  }
  throw new Error(`timed out waiting for ${what}`);
}

interface Inc {
  id: string;
  number: string;
  status: string;
  applicationName: string;
  investigation: {
    confidence: number;
    recommendedActionId: string | null;
    memoryInfluence: string | null;
  } | null;
}

token = (
  await api<{ accessToken: string }>('POST', '/auth/login', {
    email: 'devops@phoenix.local',
    password,
  })
).accessToken;
console.log(`${at()} logged in as devops`);
if (memoryArg === 'ON' || memoryArg === 'OFF') {
  await api('PUT', '/ai/memory-mode', { memoryMode: memoryArg });
  console.log(`${at()} memory ${memoryArg}`);
}
const before = new Set(
  (await api<{ items: Inc[] }>('GET', '/incidents?limit=100')).items.map((i) => i.id),
);
await api('POST', '/simulation/trigger', { scenario: 'FAILED_DEPLOYMENT', stubborn });
console.log(`${at()} triggered FAILED_DEPLOYMENT${stubborn ? ' (stubborn)' : ''}`);

const incident = await waitFor('incident', async () =>
  (await api<{ items: Inc[] }>('GET', '/incidents?limit=20')).items.find((i) => !before.has(i.id)),
);
console.log(`${at()} ${incident.number} created on ${incident.applicationName}`);

const awaiting = await waitFor('approval state', async () => {
  const i = await api<Inc>('GET', `/incidents/${incident.id}`);
  return ['AWAITING_APPROVAL', 'RESOLVED', 'ESCALATED'].includes(i.status) ? i : null;
});
console.log(
  `${at()} ${awaiting.status} · confidence ${awaiting.investigation?.confidence} · action ${awaiting.investigation?.recommendedActionId}`,
);
if (awaiting.investigation?.memoryInfluence)
  console.log(`${at()} memory: ${awaiting.investigation.memoryInfluence}`);

if (awaiting.status === 'AWAITING_APPROVAL') {
  const approvals = await api<{ items: Array<{ id: string; actionId: string }> }>(
    'GET',
    `/approvals?status=PENDING&incidentId=${incident.id}`,
  );
  const approval = approvals.items[0];
  if (!approval) throw new Error('no pending approval');
  await api('POST', `/approvals/${approval.id}/approve`, { note: 'demo:run' });
  console.log(`${at()} approved ${approval.actionId}`);
}
const final = await waitFor(
  'final state',
  async () => {
    const i = await api<Inc>('GET', `/incidents/${incident.id}`);
    return ['RESOLVED', 'ESCALATED', 'CLOSED'].includes(i.status) ? i : null;
  },
  180_000,
);
console.log(`${at()} ${final.number} → ${final.status}`);
process.exit(final.status === (stubborn ? 'ESCALATED' : 'RESOLVED') ? 0 : 1);

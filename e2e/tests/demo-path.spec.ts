import { test, expect } from '@playwright/test';
import { Api, withAdmin } from './helpers';

test.describe.configure({ mode: 'serial' });
test.setTimeout(420_000);

let api: Api;
let firstConfidence = 0;
let originalCooldown: number | undefined;
test.beforeAll(async ({ playwright }) => {
  const ctx = await playwright.request.newContext();
  api = new Api(ctx);
  // demo:reset re-syncs the backend app registry within 5 s.
  await new Promise((r) => setTimeout(r, 6000));
  await api.login('devops@phoenix.local');
  await api.setMemory('ON');
  // Keep repeat incidents from being suppressed by the detection cooldown.
  await withAdmin(ctx, async (admin) => {
    const cfg = await admin.call<{ detection: { cooldownMs: number } }>('GET', '/config');
    originalCooldown = cfg.detection.cooldownMs;
    await admin.call('PUT', '/config', { detection: { cooldownMs: 1000 } });
  });
});

test.afterAll(async ({ playwright }) => {
  if (originalCooldown === undefined) return;
  const ctx = await playwright.request.newContext();
  await withAdmin(ctx, async (admin) => {
    await admin.call('PUT', '/config', { detection: { cooldownMs: originalCooldown } });
  });
});

test('1. demo path: failed deploy is detected, approved and verified RESOLVED', async () => {
  const { awaiting, final } = await api.runDemo();
  expect(awaiting.status).toBe('AWAITING_APPROVAL');
  expect(awaiting.investigation?.recommendedActionId).toBe('ROLLBACK_DEPLOYMENT');
  firstConfidence = awaiting.investigation?.confidence ?? 0;
  expect(final.status).toBe('RESOLVED');
});

test('2. repeat incident recalls the prior resolved incident from memory', async () => {
  const { awaiting, final } = await api.runDemo();
  expect(awaiting.investigation?.memoryInfluence).toBeTruthy();
  // Seeded history already lifts the first run, so confidence must not drop (it may stay equal).
  expect(awaiting.investigation?.confidence).toBeGreaterThanOrEqual(firstConfidence);
  expect(final.status).toBe('RESOLVED');
});

test('3. memory OFF gives lower confidence and no memory; ON is higher', async () => {
  await api.setMemory('OFF');
  const off = await api.runDemo();
  expect(off.awaiting.investigation?.memoryInfluence ?? null).toBeNull();
  await api.setMemory('ON');
  const on = await api.runDemo();
  expect(on.awaiting.investigation?.memoryInfluence).toBeTruthy();
  expect(on.awaiting.investigation!.confidence).toBeGreaterThan(
    off.awaiting.investigation!.confidence,
  );
});

test('4. stubborn failure is not marked resolved and ends ESCALATED', async () => {
  const { final } = await api.runDemo(true);
  expect(final.status).toBe('ESCALATED');
});

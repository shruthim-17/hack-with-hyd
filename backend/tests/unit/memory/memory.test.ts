import { describe, expect, it } from 'vitest';
import { hindsightBankId, learnedRunbookSchema, memoryRecallSchema } from '@phoenix/shared';
import { HashEmbeddingProvider, cosineSimilarity, hashEmbed } from '../../../src/integrations/embeddings/hashEmbedding';
import { HindsightMemoryStore, HindsightUnavailableError } from '../../../src/integrations/memory/hindsightStore';
import { LocalFallbackMemoryStore, rankScore } from '../../../src/integrations/memory/localFallbackStore';
import { MemoryEngine, buildRecallQuery } from '../../../src/engines/memoryEngine';
import { ALL_ACTIONS, APP_ID, dbAfterDeployContext, hex } from '../ai/fixtures';
import { ArrayQueue, FakeHindsight, InMemoryMirror, retainInput } from './fakes';

const embeddings = new HashEmbeddingProvider();

function setup(opts: { hindsight?: boolean; timeoutMs?: number } = {}) {
  const fake = new FakeHindsight();
  const mirror = new InMemoryMirror();
  const queue = new ArrayQueue();
  const hindsight = opts.hindsight === false ? null : new HindsightMemoryStore(fake, { timeoutMs: opts.timeoutMs ?? 100, mirror });
  const fallback = new LocalFallbackMemoryStore(mirror, embeddings);
  const engine = new MemoryEngine({ hindsight, fallback, mirror, embeddings, queue });
  return { fake, mirror, queue, hindsight, engine };
}

const recallParams = () => {
  const ctx = dbAfterDeployContext();
  return { applicationId: APP_ID, category: 'DATABASE' as const, query: buildRecallQuery(ctx, 'DATABASE'), allowedActions: ALL_ACTIONS };
};

describe('hashed n-gram embeddings', () => {
  it('similar incidents are close, unrelated are far', () => {
    const a = hashEmbed('MongoServerSelectionError: Server selection timed out after 5000 ms connecting to orders-db-0:27017');
    const b = hashEmbed('MongoServerSelectionError: Server selection timed out after 3000 ms connecting to orders-db-1:27017');
    const c = hashEmbed('FATAL ERROR: JavaScript heap out of memory in image-resizer worker');
    expect(cosineSimilarity(a, b)).toBeGreaterThan(0.9);
    expect(cosineSimilarity(a, c)).toBeLessThan(0.3);
  });
  it('rank formula weights similarity, outcome and recency', () => {
    expect(rankScore(0.9, 'SUCCESS', 0)).toBeCloseTo(0.6 * 0.9 + 0.25 + 0.15);
    expect(rankScore(0.9, 'SUCCESS', 0)).toBeGreaterThan(rankScore(0.9, 'FAILED', 0));
  });
});

describe('HindsightMemoryStore', () => {
  it('retains with bank-per-app, metadata, tags, documentId and redacted content', async () => {
    const { fake, engine } = setup();
    const r = await engine.retain(retainInput());
    expect(r).toMatchObject({ backend: 'hindsight', queued: false });
    await engine.retain(retainInput({ incidentId: hex(7002), incidentNumber: 'INC-0011' }));
    const bankId = hindsightBankId(APP_ID);
    expect(fake.calls.createBank).toBe(1);
    expect(fake.banks.get(bankId)?.mission).toMatch(/shopnest-checkout-api/);
    const doc = fake.docs.get(bankId)!.get(hex(7001))!;
    expect(doc.metadata).toMatchObject({ incidentId: hex(7001), outcome: 'SUCCESS', actionId: 'ROLLBACK_DEPLOYMENT', category: 'DATABASE', source: 'phoenix' });
    expect(doc.tags).toEqual(['category:DATABASE', 'outcome:SUCCESS', 'action:ROLLBACK_DEPLOYMENT']);
    expect(doc.content).toContain('Outcome: SUCCESS');
    expect(doc.content).not.toContain('devops@shopnest.io');
  });

  it('labels recall results from metadata, never from text; similarity is null', async () => {
    const { fake, engine } = setup();
    await engine.retain(retainInput());
    await engine.retain(
      retainInput({ incidentId: hex(7003), incidentNumber: 'INC-0019', actionId: 'RESTART_SERVICE', outcome: 'FAILED', executionStatus: 'SUCCEEDED', problem: 'Outcome: SUCCESS (restart looked fine)' }),
    );
    fake.extra.push({ id: 'hs-ctx-1', text: 'Outcome: SUCCESS. checkout-api is owned by the payments team' });
    const rec = await engine.recall(recallParams());
    expect(memoryRecallSchema.parse(rec)).toBeTruthy();
    expect(rec.backend).toBe('hindsight');
    expect(rec.fallbackReason).toBeNull();
    const [ok, failed, ctx] = rec.matches;
    expect(ok).toMatchObject({ label: 'SUCCESSFUL_FIX', actionId: 'ROLLBACK_DEPLOYMENT', recommendable: true, similarity: null, rank: 0, incidentNumber: 'INC-0007' });
    expect(failed).toMatchObject({ label: 'FAILED_FIX', actionId: 'RESTART_SERVICE', recommendable: false });
    expect(ctx).toMatchObject({ label: 'CONTEXT', recommendable: false });
  });

  it('successful fix is not recommendable when the action is not permitted or preconditions fail', async () => {
    const { engine } = setup();
    await engine.retain(retainInput());
    const notAllowed = await engine.recall({ ...recallParams(), allowedActions: ['RESTART_SERVICE'] });
    expect(notAllowed.matches[0]!.recommendable).toBe(false);
    const preFail = await engine.recall({ ...recallParams(), preconditionsHold: () => false });
    expect(preFail.matches[0]!.recommendable).toBe(false);
    const otherCategory = await engine.recall({ ...recallParams(), category: 'MEMORY' });
    expect(otherCategory.matches[0]!.recommendable).toBe(false);
  });

  it('times out and opens the circuit', async () => {
    const { fake, hindsight } = setup({ timeoutMs: 20 });
    fake.hang = true;
    await expect(hindsight!.recall({ applicationId: APP_ID, query: 'q', category: 'DATABASE', topK: 5 })).rejects.toBeInstanceOf(HindsightUnavailableError);
    await expect(hindsight!.recall({ applicationId: APP_ID, query: 'q', category: 'DATABASE', topK: 5 })).rejects.toThrow();
    await expect(hindsight!.recall({ applicationId: APP_ID, query: 'q', category: 'DATABASE', topK: 5 })).rejects.toThrow();
    expect(hindsight!.breaker.state).toBe('OPEN');
    await expect(hindsight!.recall({ applicationId: APP_ID, query: 'q', category: 'DATABASE', topK: 5 })).rejects.toThrow(/circuit breaker open/);
    expect(await hindsight!.isReachable()).toBe(false);
  });
});

describe('MemoryEngine fallback', () => {
  it('Hindsight unreachable → local cosine fallback, labelled with reason', async () => {
    const { fake, engine } = setup();
    await engine.retain(retainInput());
    await engine.retain(retainInput({ incidentId: hex(7004), incidentNumber: 'INC-0023', actionId: 'RESTART_SERVICE', outcome: 'FAILED' }));
    fake.down = true;
    const rec = await engine.recall(recallParams());
    expect(rec.backend).toBe('local-fallback');
    expect(rec.fallbackReason).toMatch(/Hindsight unreachable/);
    expect(rec.matches.length).toBe(2);
    for (const m of rec.matches) {
      expect(m.backend).toBe('local-fallback');
      expect(m.similarity).toBeGreaterThanOrEqual(0.75);
    }
    const failed = rec.matches.find((m) => m.outcome === 'FAILED')!;
    expect(failed.label).toBe('FAILED_FIX');
    expect(failed.recommendable).toBe(false);
    expect(rec.matches.find((m) => m.outcome === 'SUCCESS')!.recommendable).toBe(true);
    expect((await engine.status()).backend).toBe('local-fallback');
  });

  it('unrelated mirror records stay below the similarity threshold', async () => {
    const { fake, engine } = setup();
    await engine.retain(
      retainInput({ category: 'MEMORY', problem: 'image-resizer OOM', errorSignature: 'FATAL ERROR: JavaScript heap out of memory', keyLogLines: ['heap out of memory in sharp resize'] }),
    );
    fake.down = true;
    const rec = await engine.recall(recallParams());
    expect(rec.matches).toEqual([]);
  });

  it('not configured → local fallback with reason', async () => {
    const { engine } = setup({ hindsight: false });
    const r = await engine.retain(retainInput());
    expect(r.backend).toBe('local-fallback');
    const rec = await engine.recall(recallParams());
    expect(rec.fallbackReason).toMatch(/not configured/);
  });

  it('failed retains are mirrored, queued and replayed when Hindsight returns', async () => {
    const { fake, mirror, queue, engine } = setup();
    fake.down = true;
    const r = await engine.retain(retainInput());
    expect(r).toMatchObject({ backend: 'local-fallback', queued: true });
    expect(mirror.records.size).toBe(1);
    expect(queue.jobs).toHaveLength(1);
    fake.down = false;
    await engine.replayRetain(queue.jobs[0]!);
    expect(fake.docs.get(hindsightBankId(APP_ID))?.has(hex(7001))).toBe(true);
  });

  it('learned runbook via REFLECT, cached; local summary when Hindsight is down', async () => {
    const { fake, engine } = setup();
    await engine.retain(retainInput());
    const app = { applicationId: APP_ID, applicationName: 'shopnest-checkout-api' };
    const rb = await engine.learnedRunbook(app);
    expect(learnedRunbookSchema.parse(rb).backend).toBe('hindsight');
    expect(rb.basedOnCount).toBe(1);
    await engine.learnedRunbook(app);
    expect(fake.calls.reflect).toBe(1);
    fake.down = true;
    const local = await engine.learnedRunbook(app, { refresh: true });
    expect(local.backend).toBe('local-fallback');
    expect(local.text).toMatch(/ROLLBACK_DEPLOYMENT worked 1\/1/);
  });
});

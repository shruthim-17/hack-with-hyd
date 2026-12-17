import { describe, expect, it, vi } from 'vitest';
import { INVESTIGATION_STEPS, investigationReportSchema, learningCurveSchema, type InvestigationReport } from '@phoenix/shared';
import { InvestigationAgent } from '../../../src/agents/investigationAgent';
import { MemoryAgent } from '../../../src/agents/memoryAgent';
import { MemoryEngine } from '../../../src/engines/memoryEngine';
import { RootCauseEngine, applyMemoryPolicy } from '../../../src/engines/rootCauseEngine';
import { actionEffectiveness, aiAccuracy, applyFeedback, buildLearningCurve } from '../../../src/engines/learningEngine';
import { AIService } from '../../../src/integrations/ai/aiService';
import { HashEmbeddingProvider } from '../../../src/integrations/embeddings/hashEmbedding';
import { HindsightMemoryStore } from '../../../src/integrations/memory/hindsightStore';
import { LocalFallbackMemoryStore } from '../../../src/integrations/memory/localFallbackStore';
import { hindsightBankId } from '@phoenix/shared';
import { APP_ID, dbAfterDeployContext, hex, match, recall } from '../ai/fixtures';
import { FakeHindsight, InMemoryMirror, retainInput } from './fakes';

function build() {
  const fake = new FakeHindsight();
  const mirror = new InMemoryMirror();
  const embeddings = new HashEmbeddingProvider();
  const memory = new MemoryEngine({
    hindsight: new HindsightMemoryStore(fake, { timeoutMs: 100, mirror }),
    fallback: new LocalFallbackMemoryStore(mirror, embeddings),
    mirror,
    embeddings,
  });
  const progress = vi.fn();
  const memoryRecalled = vi.fn();
  const saved: InvestigationReport[] = [];
  let n = 900;
  const agent = new InvestigationAgent({
    rootCause: new RootCauseEngine(new AIService({ provider: null })),
    memory,
    emitter: { progress, memoryRecalled },
    reports: { save: async (r) => void saved.push(r) },
    newId: () => hex(n++),
  });
  return { fake, mirror, memory, agent, progress, memoryRecalled, saved };
}

describe('InvestigationAgent with Memory ON/OFF', () => {
  it('OFF skips recall entirely and is less confident than ON with a seeded successful memory', async () => {
    const { fake, memory, agent, progress, memoryRecalled, saved } = build();
    await new MemoryAgent(memory).retainOutcome(retainInput());
    const recallsBefore = fake.calls.recall;

    const off = await agent.investigate(dbAfterDeployContext(), { memoryMode: 'OFF' });
    expect(fake.calls.recall).toBe(recallsBefore);
    expect(memoryRecalled).not.toHaveBeenCalled();
    expect(off.memoryMode).toBe('OFF');
    expect(off.memory).toBeNull();
    expect(off.output!.memoryInfluence).toBeNull();

    const on = await agent.investigate(dbAfterDeployContext(), { memoryMode: 'ON' });
    expect(fake.calls.recall).toBe(recallsBefore + 1);
    expect(memoryRecalled).toHaveBeenCalledOnce();
    expect(on.memory!.backend).toBe('hindsight');
    expect(on.memory!.matches[0]).toMatchObject({ label: 'SUCCESSFUL_FIX', recommendable: true });
    expect(on.output!.confidence).toBeGreaterThan(off.output!.confidence);
    expect(on.output!.recommendedActionId).toBe('ROLLBACK_DEPLOYMENT');
    expect(on.output!.memoryInfluence).toMatch(/INC-0007/);

    for (const r of [off, on]) {
      expect(investigationReportSchema.parse(r)).toBeTruthy();
      expect(r.status).toBe('COMPLETED');
      expect(r.steps.map((s) => s.step)).toEqual([...INVESTIGATION_STEPS]);
    }
    expect(progress).toHaveBeenCalledTimes(12);
    expect(saved.filter((r) => r.status === 'COMPLETED')).toHaveLength(2);
  });

  it('Hindsight down during investigation → LOCAL FALLBACK recall labelled in the report', async () => {
    const { fake, memory, agent } = build();
    await memory.retain(retainInput());
    fake.down = true;
    const r = await agent.investigate(dbAfterDeployContext(), { memoryMode: 'ON' });
    expect(r.memory!.backend).toBe('local-fallback');
    expect(r.memory!.fallbackReason).toMatch(/Hindsight unreachable/);
    expect(r.steps.find((s) => s.step === 'querying_memory')!.message).toMatch(/LOCAL FALLBACK/);
    expect(investigationReportSchema.parse(r)).toBeTruthy();
  });

  it('memory policy: an LLM recommending a previously failed action is overridden', () => {
    const ctx = dbAfterDeployContext({
      memory: recall([
        match({ memoryId: 'm1', label: 'FAILED_FIX', actionId: 'RESTART_SERVICE', outcome: 'FAILED' }),
        match({ memoryId: 'm2', label: 'SUCCESSFUL_FIX', actionId: 'ROLLBACK_DEPLOYMENT', outcome: 'SUCCESS', recommendable: true }),
      ]),
    });
    const out = applyMemoryPolicy(
      {
        problem: 'p', affectedService: 's', rootCause: 'r', category: 'DATABASE', severity: 'P0', confidence: 0.8,
        facts: [], hypotheses: [], impact: '', recommendedActionId: 'RESTART_SERVICE', alternativeActionIds: ['RETRY_API'],
        requiresApproval: false, memoryInfluence: null, summary: '', source: 'groq',
      },
      ctx,
      'ON',
    );
    expect(out.recommendedActionId).toBe('ROLLBACK_DEPLOYMENT');
    expect(out.confidence).toBeCloseTo(0.7);
    expect(out.memoryInfluence).toMatch(/RESTART_SERVICE failed/);
  });
});

describe('learningEngine', () => {
  it('feedback re-retains with the same documentId (upsert)', async () => {
    const { fake, mirror, memory } = build();
    await memory.retain(retainInput());
    const { input } = await applyFeedback(memory, retainInput(), {
      confirmed: false,
      correctedRootCause: 'DB_HOST in v2.2.4 pointed at the staging replica',
      recommendationHelpful: true,
    });
    expect(input.confirmedRootCause).toMatch(/staging replica/);
    const bank = fake.docs.get(hindsightBankId(APP_ID))!;
    expect(bank.size).toBe(1);
    expect(bank.get(hex(7001))!.content).toMatch(/Human-confirmed root cause: DB_HOST/);
    expect(mirror.records.get(hex(7001))!.confirmedRootCause).toMatch(/staging replica/);
  });

  it('effectiveness per action/category and honest AI accuracy', () => {
    const perf = actionEffectiveness([
      { recoveryAction: 'ROLLBACK_DEPLOYMENT', category: 'DATABASE', outcome: 'SUCCESS' },
      { recoveryAction: 'ROLLBACK_DEPLOYMENT', category: 'DATABASE', outcome: 'SUCCESS' },
      { recoveryAction: 'RESTART_SERVICE', category: 'DATABASE', outcome: 'FAILED' },
      { recoveryAction: 'RESTART_SERVICE', category: 'DATABASE', outcome: 'SUCCESS' },
      { recoveryAction: 'RESTART_SERVICE', category: 'DATABASE', outcome: 'REJECTED' },
    ]);
    expect(perf[0]).toMatchObject({ actionId: 'ROLLBACK_DEPLOYMENT', successes: 2, failures: 0, effectiveness: 1 });
    expect(perf[1]).toMatchObject({ actionId: 'RESTART_SERVICE', successes: 1, failures: 1, effectiveness: 0.5 });
    expect(aiAccuracy([])).toMatchObject({ accuracy: null });
    expect(aiAccuracy([{ confirmed: true }, { confirmed: true }, { confirmed: false }]).accuracy).toBeCloseTo(0.667);
  });

  it('learning curve is ordered oldest → newest with the memories used per decision', () => {
    const report = (confidence: number, mode: 'ON' | 'OFF', memIds: string[]): InvestigationReport => ({
      id: hex(1), incidentId: hex(2), status: 'COMPLETED', steps: [], memoryMode: mode,
      memory: mode === 'ON' ? recall(memIds.map((id) => match({ memoryId: id, label: 'SUCCESSFUL_FIX' }))) : null,
      output: { problem: 'p', affectedService: 's', rootCause: 'r', category: 'DATABASE', severity: 'P0', confidence, facts: [], hypotheses: [], impact: '', recommendedActionId: null, alternativeActionIds: [], requiresApproval: true, memoryInfluence: null, summary: '', source: 'fallback' },
      provider: 'fallback', model: null, latencyMs: 1, tokens: null, droppedFacts: 0, suspiciousLines: 0, fallbackReason: null,
      startedAt: '2026-12-01T00:00:00.000Z', completedAt: '2026-12-01T00:00:01.000Z',
    });
    const curve = buildLearningCurve({
      fingerprint: 'shopnest-checkout-api:DATABASE:mongo-timeout',
      applicationName: 'shopnest-checkout-api',
      category: 'DATABASE',
      entries: [
        { incident: { id: hex(13), number: 'INC-0042', detectedAt: '2026-12-17T09:42:40.000Z' }, report: report(0.93, 'ON', ['m1', 'm2']), mttrMs: 41_000, outcome: 'SUCCESS' },
        { incident: { id: hex(11), number: 'INC-0007', detectedAt: '2026-12-02T14:11:00.000Z' }, report: report(0.58, 'OFF', []), mttrMs: 184_000, outcome: 'SUCCESS' },
        { incident: { id: hex(12), number: 'INC-0023', detectedAt: '2026-12-09T08:03:00.000Z' }, report: report(0.84, 'ON', ['m1']), mttrMs: 77_000, outcome: 'SUCCESS' },
      ],
    });
    expect(learningCurveSchema.parse(curve)).toBeTruthy();
    expect(curve.points.map((p) => p.incidentNumber)).toEqual(['INC-0007', 'INC-0023', 'INC-0042']);
    expect(curve.points.map((p) => p.confidence)).toEqual([0.58, 0.84, 0.93]);
    expect(curve.points[0]!.memoriesUsed).toEqual([]);
    expect(curve.points[2]!.memoriesUsed.map((m) => m.memoryId)).toEqual(['m1', 'm2']);
  });
});

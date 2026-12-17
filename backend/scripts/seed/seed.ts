/**
 * Seeds a fresh Phoenix install (spec §24): users, 3 monitored apps, ~20 realistic historical
 * incidents with timelines, investigations, recovery attempts, approvals, deployments, config
 * snapshots, memory (retained into each app's Hindsight bank + Mongo mirror) and a valid
 * audit hash chain. Idempotent: wipes Phoenix collections first.
 */
import bcrypt from 'bcryptjs';
import mongoose, { Types } from 'mongoose';
import { HindsightClient } from '@vectorize-io/hindsight-client';
import type { InvestigationOutput, MetricSnapshot } from '@phoenix/shared';
import type { Env } from '../../src/config/env';
import { MemoryEngine } from '../../src/engines/memoryEngine';
import { fingerprintOf, normaliseSignature } from '../../src/engines/detectionEngine';
import { HashEmbeddingProvider } from '../../src/integrations/embeddings/hashEmbedding';
import {
  HindsightMemoryStore,
  LocalFallbackMemoryStore,
  type HindsightClientPort,
} from '../../src/integrations/memory';
import { memoryMirrorRepo } from '../../src/orchestrator/repos';
import {
  ApprovalModel,
  ConfigSnapshotModel,
  CounterModel,
  DeploymentEventModel,
  IncidentModel,
  IncidentTimelineEventModel,
  InvestigationReportModel,
  RecoveryActionModel,
  UserModel,
  ApplicationModel,
} from '../../src/models';
import { appendAudit } from '../../src/services/auditService';
import { redact } from '../../src/security/redact';
import { DAY, MIN, SEED_APPS, SEED_INCIDENTS, SEED_USERS, type SeedIncident } from './catalogue';

/** Collections owned by Phoenix that the seed/reset rebuilds (raw drop bypasses append-only hooks). */
const COLLECTIONS = [
  'users',
  'refreshtokens',
  'applications',
  'monitoringmetrics',
  'metricrollups',
  'applicationlogs',
  'incidents',
  'incidenttimelineevents',
  'investigationreports',
  'recoveryactions',
  'incidentmemories',
  'approvals',
  'auditlogs',
  'deploymentevents',
  'configsnapshots',
  'notifications',
  'systemconfigurations',
  'jobs',
  'executionlocks',
  'counters',
  'redactionstats',
];

export function seedPassword(env: Env): string {
  const p = process.env.SEED_PASSWORD;
  if (p) return p;
  if (env.NODE_ENV === 'production') throw new Error('SEED_PASSWORD must be set in production');
  return 'Phoenix-Demo-2026!'; // local development only (documented in README)
}

const snap = (
  s: { responseTime: number; errorRate: number; cpuUsage: number; memoryUsage: number },
  status: string,
): MetricSnapshot => ({ ...s, status });

export async function wipe(): Promise<void> {
  const db = mongoose.connection.db;
  if (!db) throw new Error('Not connected');
  const existing = new Set((await db.listCollections().toArray()).map((c) => c.name));
  for (const c of COLLECTIONS) if (existing.has(c)) await db.dropCollection(c);
  await Promise.all(
    mongoose.modelNames().map((n) =>
      mongoose
        .model(n)
        .syncIndexes()
        .catch(() => undefined),
    ),
  );
}

export async function seed(
  env: Env,
  log: (msg: string) => void = console.log,
): Promise<{ apps: Record<string, string> }> {
  await wipe();
  const now = Date.now();
  const actor = 'phoenix-seed';

  // ── Users ────────────────────────────────────────────────────────────────
  const passwordHash = await bcrypt.hash(seedPassword(env), 12);
  const users: Record<string, { id: string; name: string }> = {};
  for (const u of SEED_USERS) {
    const doc = await UserModel.create({
      name: u.name,
      email: u.email,
      role: u.role,
      passwordHash,
    });
    users[u.key] = { id: String(doc._id), name: u.name };
    await appendAudit({
      action: 'user.created',
      actor,
      actorRole: 'SYSTEM',
      target: u.email,
      data: { role: u.role },
      requestId: null,
    });
  }

  // ── Applications ─────────────────────────────────────────────────────────
  const apps: Record<string, string> = {};
  for (const a of SEED_APPS) {
    const doc = await ApplicationModel.create({
      name: a.name,
      baseUrl: env[a.baseUrlFrom],
      environment: a.environment,
      description: a.description,
      monitoringIntervalMs: a.environment === 'demo' ? 5_000 : 30_000,
      healthEndpoint: a.healthEndpoint,
      endpoints: a.endpoints,
      status: 'UNKNOWN',
      createdBy: users.admin?.id,
    });
    apps[a.key] = String(doc._id);
    await appendAudit({
      action: 'application.created',
      actor: users.admin?.name ?? actor,
      actorRole: 'ADMIN',
      target: a.name,
      data: { environment: a.environment },
      requestId: null,
    });
  }
  await ConfigSnapshotModel.create([
    {
      applicationId: apps.shopnest,
      configVersion: 'cfg-0409',
      label: 'checkout-api baseline (DEFAULT_CURRENCY=INR, DB_POOL_SIZE=20)',
      knownGood: true,
      source: 'seed',
      takenAt: new Date(now - 20 * DAY),
    },
    {
      applicationId: apps.inventory,
      configVersion: 'cfg-inv-0905',
      label: 'inventory-sync baseline (RESERVE_V2=true)',
      knownGood: true,
      source: 'seed',
      takenAt: new Date(now - 3 * DAY),
    },
  ]);

  // ── Memory engine (Hindsight + mirror) ───────────────────────────────────
  const embeddings = new HashEmbeddingProvider();
  const hindsight = env.HINDSIGHT_URL
    ? new HindsightMemoryStore(
        new HindsightClient({
          baseUrl: env.HINDSIGHT_URL,
          apiKey: env.HINDSIGHT_API_KEY,
        }) as unknown as HindsightClientPort,
        { mirror: memoryMirrorRepo },
      )
    : null;
  const memory = new MemoryEngine({
    hindsight,
    fallback: new LocalFallbackMemoryStore(memoryMirrorRepo, embeddings, {
      minSimilarity: env.MEMORY_MIN_SIMILARITY,
    }),
    mirror: memoryMirrorRepo,
    embeddings,
    redactor: { redact: (t) => redact(t) },
  });
  const hindsightUp = hindsight ? await hindsight.isReachable().catch(() => false) : false;
  log(
    `memory: ${hindsightUp ? 'Hindsight reachable; retaining into per-app banks' : 'Hindsight unreachable; using local mirror only'}`,
  );

  // ── Historical incidents (oldest first so INC numbers increase with time) ─
  const sorted = [...SEED_INCIDENTS].sort((a, b) => b.daysAgo - a.daysAgo);
  let seq = 0;
  for (const s of sorted) {
    seq++;
    await seedIncident(s, seq);
  }
  await CounterModel.updateOne({ _id: 'incident' }, { $set: { seq } }, { upsert: true });
  log(
    `seeded ${SEED_USERS.length} users, ${SEED_APPS.length} apps, ${sorted.length} historical incidents`,
  );
  return { apps };

  async function seedIncident(s: SeedIncident, n: number): Promise<void> {
    const app = SEED_APPS.find((a) => a.key === s.app)!;
    const applicationId = apps[s.app]!;
    // Spread incidents within the day so timelines look natural.
    const failureStartedAt = new Date(now - s.daysAgo * DAY - ((n * 7919) % 600) * MIN);
    const detectedAt = new Date(failureStartedAt.getTime() + s.mttdMin * MIN);
    const resolvedAt = s.mttrMin !== null ? new Date(detectedAt.getTime() + s.mttrMin * MIN) : null;
    const endAt = resolvedAt ?? new Date(detectedAt.getTime() + 12 * MIN);
    const number = `INC-${String(n).padStart(4, '0')}`;
    const fingerprint = fingerprintOf(applicationId, s.category, normaliseSignature(s.signature));
    const incidentId = new Types.ObjectId();
    const reportId = new Types.ObjectId();

    let deployId: string | null = null;
    if (s.deploy) {
      const dep = await DeploymentEventModel.create({
        applicationId,
        version: s.deploy.version,
        previousVersion: s.deploy.previousVersion,
        status:
          s.outcome === 'SUCCESS' && s.action === 'ROLLBACK_DEPLOYMENT' ? 'ROLLED_BACK' : 'FAILED',
        notes: s.deploy.notes,
        deployedBy: 'github-actions',
        deployedAt: new Date(failureStartedAt.getTime() - 40_000),
      });
      deployId = String(dep._id);
    }

    const facts = [
      {
        text: `${s.signature} began at ${failureStartedAt.toISOString().slice(11, 19)} UTC on ${app.name}`,
        evidenceRefs: [`incident:${incidentId}`],
      },
      ...(deployId
        ? [
            {
              text: `Failure started ${Math.round(40)}s after deploy ${s.deploy!.version}`,
              evidenceRefs: [`deploy:${deployId}`],
            },
          ]
        : []),
    ];
    const output: InvestigationOutput = {
      problem: s.title,
      affectedService: app.name,
      rootCause: s.rootCause,
      category: s.category,
      severity: s.severity,
      confidence: s.confidence,
      facts,
      hypotheses: s.correctedRootCause ? [{ text: s.correctedRootCause, likelihood: 0.4 }] : [],
      impact:
        s.severity === 'P0' ? `${app.name} unavailable for customers` : `Degraded ${app.name}`,
      recommendedActionId: s.action,
      alternativeActionIds: [],
      requiresApproval: s.action === 'ROLLBACK_DEPLOYMENT' || s.action === 'RESTORE_CONFIGURATION',
      memoryInfluence: null,
      summary: `${s.rootCause} Recommended ${s.action ?? 'manual investigation'}.`,
      source: 'fallback',
    };

    const status = s.outcome === 'SUCCESS' ? (s.daysAgo <= 2 ? 'RESOLVED' : 'CLOSED') : 'CLOSED';
    await IncidentModel.create({
      _id: incidentId,
      number,
      applicationId,
      applicationName: app.name,
      title: s.title,
      description: s.signature,
      category: s.category,
      severity: s.severity,
      status,
      fingerprint,
      detectedAt,
      failureStartedAt,
      investigation: output,
      rootCause: s.correctedRootCause ?? s.rootCause,
      evidenceRefs: facts.flatMap((f) => f.evidenceRefs),
      recommendedAction: s.action,
      resolvedAt,
      closedAt: status === 'CLOSED' ? new Date(endAt.getTime() + 30 * MIN) : null,
      resolutionNotes:
        status === 'CLOSED'
          ? s.outcome === 'SUCCESS'
            ? `Recovered via ${s.action}; verified healthy.`
            : `Escalated: ${s.rejectedReason ?? 'automatic fix did not pass verification'}.`
          : null,
      aiSummary: output.summary,
      reportId,
      feedback:
        s.humanConfirmed || s.correctedRootCause
          ? [
              {
                userId: users.devops?.id,
                userName: users.devops?.name,
                confirmed: !s.correctedRootCause,
                correctedRootCause: s.correctedRootCause ?? undefined,
                recommendationHelpful: s.outcome === 'SUCCESS',
                notes: s.correctedRootCause
                  ? 'Corrected after review'
                  : 'Confirmed in post-incident review',
                at: endAt,
              },
            ]
          : [],
      createdBy: 'phoenix-detection',
    });

    await InvestigationReportModel.create({
      _id: reportId,
      incidentId,
      status: 'COMPLETED',
      steps: [
        'collecting_evidence',
        'analysing_logs',
        'querying_memory',
        'reasoning',
        'validating',
        'done',
      ].map((step, i) => ({
        step,
        message: step.replace('_', ' '),
        at: new Date(detectedAt.getTime() + i * 2000),
      })),
      output,
      memoryMode: 'ON',
      memory: null,
      provider: 'fallback',
      model: null,
      latencyMs: 180 + ((n * 37) % 400),
      tokens: null,
      droppedFacts: 0,
      suspiciousLines: 0,
      fallbackReason: 'seeded history',
      startedAt: detectedAt,
      completedAt: new Date(detectedAt.getTime() + 12_000),
    });

    const tl = (stage: string, type: string, message: string, at: Date, by = 'phoenix') => ({
      incidentId,
      stage,
      type,
      message,
      actor: by,
      at,
    });
    const timeline = [
      tl('MONITOR', 'monitor.breach', `Monitoring saw breaches on ${app.name}`, failureStartedAt),
      tl(
        'DETECT',
        'failure.detected',
        `${s.category} failure detected (${s.severity}): ${s.signature}`,
        detectedAt,
        'phoenix-detection',
      ),
      tl('INCIDENT', 'incident.created', `${number} opened automatically`, detectedAt),
      tl(
        'ROOT_CAUSE',
        'root-cause.identified',
        `${s.rootCause} (confidence ${Math.round(s.confidence * 100)}%)`,
        new Date(detectedAt.getTime() + 12_000),
        'ai:fallback',
      ),
    ];

    if (s.action) {
      const approvalNeeded = output.requiresApproval;
      let approvalId: Types.ObjectId | null = null;
      if (approvalNeeded) {
        approvalId = new Types.ObjectId();
        const decided = s.outcome === 'REJECTED' ? 'REJECTED' : 'APPROVED';
        const approver = users[s.approvedBy ?? 'devops'] ?? users.devops!;
        await ApprovalModel.create({
          _id: approvalId,
          incidentId,
          incidentNumber: number,
          applicationId,
          actionId: s.action,
          riskLevel: 'HIGH',
          requiredRole: 'DEVOPS',
          reason: output.summary,
          evidenceRefs: output.facts.flatMap((f) => f.evidenceRefs),
          expectedResult: 'Service healthy within the verification window',
          blastRadius: `${app.name} only`,
          memoryNote: null,
          status: decided,
          requestedBy: 'phoenix-ai',
          decidedBy: approver.name,
          decidedById: approver.id,
          decisionReason: s.rejectedReason ?? 'Evidence matches; proceed.',
          expiresAt: new Date(detectedAt.getTime() + 10 * MIN),
          decidedAt: new Date(detectedAt.getTime() + 60_000),
        });
        timeline.push(
          tl(
            'POLICY',
            'approval.requested',
            `${s.action} needs DEVOPS approval`,
            new Date(detectedAt.getTime() + 15_000),
          ),
        );
        timeline.push(
          tl(
            'POLICY',
            `approval.${decided.toLowerCase()}`,
            `${decided === 'APPROVED' ? 'Approved' : 'Rejected'} by ${approver.name}${s.rejectedReason ? `: ${s.rejectedReason}` : ''}`,
            new Date(detectedAt.getTime() + 60_000),
            approver.name,
          ),
        );
        await appendAudit({
          action: `approval.${decided.toLowerCase()}`,
          actor: approver.name,
          actorRole: 'DEVOPS',
          target: number,
          data: { actionId: s.action },
          requestId: null,
        });
      }
      if (s.outcome !== 'REJECTED') {
        const started = new Date(detectedAt.getTime() + (approvalNeeded ? 70_000 : 15_000));
        const rec = await RecoveryActionModel.create({
          incidentId,
          applicationId,
          actionId: s.action,
          attempt: 1,
          idempotencyKey: `${incidentId}:${s.action}:1`,
          status: 'SUCCEEDED',
          automatic: !approvalNeeded,
          triggeredBy: approvalNeeded
            ? (users[s.approvedBy ?? 'devops']?.id ?? 'devops')
            : 'phoenix-auto',
          approvalId,
          startedAt: started,
          finishedAt: new Date(started.getTime() + 4_000),
          error: null,
          verification: {
            passed: s.outcome === 'SUCCESS',
            before: snap(s.before, 'unhealthy'),
            after: s.after
              ? snap(s.after, s.outcome === 'SUCCESS' ? 'healthy' : 'unhealthy')
              : null,
            samples: s.outcome === 'SUCCESS' ? 3 : 4,
            reason:
              s.outcome === 'SUCCESS'
                ? '3 consecutive healthy samples'
                : 'error rate stayed above threshold',
          },
        });
        await IncidentModel.updateOne(
          { _id: incidentId },
          { $addToSet: { recoveryAttemptIds: rec._id } },
        );
        timeline.push(
          tl(
            'EXECUTE',
            'recovery.executed',
            `${s.action} executed via signed control API`,
            started,
          ),
        );
        timeline.push(
          tl(
            'VERIFY',
            s.outcome === 'SUCCESS' ? 'recovery.verified' : 'recovery.failed',
            s.outcome === 'SUCCESS'
              ? 'Verification passed: healthy for the stability window'
              : 'Verification failed: escalated to on-call',
            resolvedAt ?? new Date(started.getTime() + 60_000),
          ),
        );
      }
    }
    timeline.push(
      tl(
        'LEARN',
        'memory.retained',
        `Outcome ${s.outcome} retained into memory`,
        endAt,
        'phoenix-memory',
      ),
    );
    await IncidentTimelineEventModel.insertMany(timeline);

    await memory.retain({
      applicationId,
      applicationName: app.name,
      incidentId: String(incidentId),
      incidentNumber: number,
      fingerprint,
      category: s.category,
      problem: s.title,
      errorSignature: s.signature,
      rootCause: s.rootCause,
      confirmedRootCause: s.correctedRootCause ?? (s.humanConfirmed ? s.rootCause : null),
      evidenceSummary: facts.map((f) => f.text).join(' | '),
      keyLogLines: s.logs,
      actionId: s.action,
      approvalDecision: s.rejectedReason
        ? `Rejected: ${s.rejectedReason}`
        : s.approvedBy
          ? `Approved by ${users[s.approvedBy]?.name}`
          : 'Automatic (policy allowed)',
      outcome: s.outcome,
      executionStatus: s.outcome === 'REJECTED' ? 'BLOCKED' : 'SUCCEEDED',
      verification: {
        before: snap(s.before, 'unhealthy'),
        after: s.after ? snap(s.after, s.outcome === 'SUCCESS' ? 'healthy' : 'unhealthy') : null,
      },
      resolutionTimeMs: resolvedAt ? resolvedAt.getTime() - detectedAt.getTime() : null,
      confidence: s.confidence,
      occurredAt: detectedAt.toISOString(),
    });
  }
}

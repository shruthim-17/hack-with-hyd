/**
 * Composition root: builds every engine with its real (Mongo/HTTP/Hindsight) ports and wires them
 * through the domain bus. `server.ts` calls `createRuntime`, mounts the routers and starts loops.
 */
import { HindsightClient } from '@vectorize-io/hindsight-client';
import type { Router } from 'express';
import { Types } from 'mongoose';
import {
  ACTION_IDS,
  DOMAIN_EVENTS,
  SOCKET_EVENTS,
  type DetectionRules,
  type Incident,
  type FeedbackInput,
} from '@phoenix/shared';
import { ActionExecutor } from '../actions/actionExecutor';
import { ActionRegistry } from '../actions/actionRegistry';
import { ApprovalService as HealingApprovals } from '../actions/approvalService';
import { DetectionAgent } from '../agents/detectionAgent';
import { InvestigationAgent } from '../agents/investigationAgent';
import { MemoryAgent } from '../agents/memoryAgent';
import { MonitoringAgent } from '../agents/monitoringAgent';
import { cooldownOverrideMs, type Env } from '../config/env';
import { DetectionEngine, defaultDetectionRules } from '../engines/detectionEngine';
import { IncidentResponseEngine } from '../engines/incidentResponseEngine';
import { applyFeedback } from '../engines/learningEngine';
import { MemoryEngine } from '../engines/memoryEngine';
import {
  MonitoringEngine,
  metricStatusToHealth,
  type MonitoredApp,
} from '../engines/monitoringEngine';
import { RootCauseEngine } from '../engines/rootCauseEngine';
import { SelfHealingEngine } from '../engines/selfHealingEngine';
import { VerificationEngine } from '../engines/verificationEngine';
import { createAIService } from '../integrations/ai/factory';
import type { Redactor } from '../integrations/ai/types';
import { HashEmbeddingProvider } from '../integrations/embeddings/hashEmbedding';
import {
  HindsightMemoryStore,
  LocalFallbackMemoryStore,
  type HindsightClientPort,
  type RetainInput,
} from '../integrations/memory';
import { ShopNestCollector } from '../integrations/monitoring/shopNestCollector';
import { createWorker, type Worker } from '../jobs/worker';
import type { Logger } from '../middleware/logger';
import { ApplicationModel, IncidentMemoryModel, leanToDto, recordRedactions } from '../models';
import { createApiRouter } from '../routes';
import type { RateLimitOptions } from '../middleware/rateLimit';
import { redact } from '../security/redact';
import type { SecretVault } from '../security/secretVault';
import { createCoreServices, type CoreServices } from '../services';
import type { Broadcaster } from '../sockets';
import { DomainBus } from './bus';
import {
  createControlTransport,
  createDemoControlClient,
  createHealthProbe,
  createHttpProbe,
} from './demoControl';
import { createMemoryPort } from './memoryPort';
import { INVESTIGATE_JOB, Orchestrator } from './orchestrator';
import {
  RETAIN_JOB,
  approvalRepo,
  createExecutionRepo,
  detectionRepo,
  evidenceRepo,
  incidentRepo,
  lockRepo,
  memoryMirrorRepo,
  reportRepo,
  retainQueue,
  storeLogs,
  storeMetric,
  timelineSink,
} from './repos';
import { createLeadRouter } from './routes';
import { createSimulation, findDemoAppId } from './simulation';

export interface RuntimeDeps {
  env: Env;
  logger: Logger;
  vault: SecretVault;
  broadcaster: Broadcaster;
  rateLimit?: RateLimitOptions;
  /** Tests: skip DNS checks for application URLs. */
  skipUrlCheck?: boolean;
  bcryptCost?: number;
}

export interface Runtime {
  routers: Router[];
  services: CoreServices;
  orchestrator: Orchestrator;
  monitoring: MonitoringEngine;
  start(): Promise<void>;
  stop(): Promise<void>;
}

export function createRuntime(d: RuntimeDeps): Runtime {
  const { env, logger, broadcaster } = d;
  const bus = new DomainBus((event, err) =>
    logger.error({ event, err: (err as Error).message }, 'domain handler failed'),
  );
  const redactor: Redactor = { redact: (t) => redact(t) };
  const allowedHosts = env.MONITOR_ALLOWED_HOSTS;

  // ── Outbound HTTP / ShopNest control ─────────────────────────────────────
  const transport = createControlTransport({
    baseUrl: env.DEMO_APP_URL,
    key: env.DEMO_APP_CONTROL_KEY,
    allowedHosts,
  });
  let demoAppId: string | null = null;
  const resolveDemoAppId = async () => (demoAppId ??= await findDemoAppId(env.DEMO_APP_URL));
  const control = createDemoControlClient(
    transport,
    async (id) => id === (await resolveDemoAppId()),
  );
  const httpProbe = createHttpProbe(allowedHosts);
  const healthProbe = createHealthProbe(httpProbe, async (id) => {
    const a = await ApplicationModel.findById(id).select('baseUrl healthEndpoint endpoints').lean();
    return a
      ? {
          baseUrl: a.baseUrl,
          healthEndpoint: a.healthEndpoint ?? '/health',
          endpoints: (a.endpoints as string[]) ?? [],
        }
      : null;
  });

  // ── AI + Hindsight memory ────────────────────────────────────────────────
  const ai = createAIService(env, { redactor, evidenceRepo, logger });
  const embeddings = new HashEmbeddingProvider();
  const hindsight = env.HINDSIGHT_URL
    ? new HindsightMemoryStore(
        new HindsightClient({
          baseUrl: env.HINDSIGHT_URL,
          apiKey: env.HINDSIGHT_API_KEY,
          userAgent: 'phoenix-ai/0.1',
        }) as unknown as HindsightClientPort,
        { mirror: memoryMirrorRepo },
      )
    : null;
  const memoryEngine = new MemoryEngine({
    hindsight,
    fallback: new LocalFallbackMemoryStore(memoryMirrorRepo, embeddings, {
      minSimilarity: env.MEMORY_MIN_SIMILARITY,
    }),
    mirror: memoryMirrorRepo,
    embeddings,
    queue: retainQueue,
    redactor,
    logger,
  });
  const memoryAgent = new MemoryAgent(memoryEngine, {}, logger);
  const investigator = new InvestigationAgent({
    rootCause: new RootCauseEngine(ai),
    memory: memoryEngine,
    reports: reportRepo,
    redactor,
    logger,
    emitter: {
      progress: (p) =>
        broadcaster.broadcast(SOCKET_EVENTS.INVESTIGATION_PROGRESS, p, { room: ['all'] }),
      memoryRecalled: (r) => broadcaster.broadcast(SOCKET_EVENTS.MEMORY_RECALLED, r),
      completed: (r) => broadcaster.broadcast(SOCKET_EVENTS.INVESTIGATION_COMPLETED, r),
    },
  });

  // ── Healing + verification ───────────────────────────────────────────────
  const cooldownMs = cooldownOverrideMs(env);
  const registry = new ActionRegistry(
    cooldownMs === null ? {} : Object.fromEntries(ACTION_IDS.map((id) => [id, { cooldownMs }])),
  );
  const executions = createExecutionRepo(
    async (incidentId) => (await incidentRepo.findById(incidentId))?.applicationId ?? null,
  );
  const incidentEngine = new IncidentResponseEngine({
    incidents: incidentRepo,
    timeline: timelineSink,
    events: bus,
  });
  const healingApprovals = new HealingApprovals({
    approvals: approvalRepo,
    registry,
    timeline: timelineSink,
    events: bus,
  });
  const verification = new VerificationEngine({
    probe: healthProbe,
    executions,
    incidentEngine,
    timeline: timelineSink,
    events: bus,
    mode: env.DEMO_MODE ? 'demo' : 'default',
    windowSeconds: env.VERIFY_WINDOW_SECONDS,
  });
  const executor = new ActionExecutor({
    registry,
    control,
    locks: lockRepo,
    executions,
    incidents: incidentRepo,
    timeline: timelineSink,
    events: bus,
    ownerId: `phoenix-${process.pid}`,
  });

  // Core services need ports that reference the orchestrator (created below); bind lazily.
  // eslint-disable-next-line prefer-const -- assigned after core services (they hold lazy ports)
  let orchestrator!: Orchestrator;
  const services = createCoreServices({
    env,
    vault: d.vault,
    broadcaster,
    logger,
    skipUrlCheck: d.skipUrlCheck,
    bcryptCost: d.bcryptCost,
    ports: {
      approvals: {
        approve: (id, actor, note) =>
          orchestrator.approve(id, { id: actor.id, role: actor.role, name: actor.name }, note),
        reject: (id, actor, reason) =>
          orchestrator.reject(id, { id: actor.id, role: actor.role, name: actor.name }, reason),
      },
      memory: createMemoryPort(memoryEngine),
      learning: { onFeedback: (incident, feedback) => onFeedback(incident, feedback) },
      transitions: {
        async transition(incidentId, to, reason, actor) {
          const s = await orchestrator.state(incidentId);
          const st = await incidentEngine.transition(incidentId, s.status, to, reason, actor);
          return (await services.incidents.get(st.id)) as Incident;
        },
      },
      applicationHooks: {
        onCreated: async () => syncApps(),
        onDeleted: async () => syncApps(),
      },
    },
  });

  const healing = new SelfHealingEngine({
    registry,
    executor,
    approvals: healingApprovals,
    incidentEngine,
    verification,
    executions,
    control,
    timeline: timelineSink,
    events: bus,
    policy: async () => (await services.config.get()).safety,
  });

  orchestrator = new Orchestrator({
    bus,
    broadcaster,
    notifications: services.notifications,
    investigator,
    memoryAgent,
    healing,
    healingApprovals,
    incidentEngine,
    timeline: timelineSink,
    logger,
  });
  orchestrator.attach();

  async function onFeedback(incident: Incident, feedback: FeedbackInput): Promise<void> {
    const m = await IncidentMemoryModel.findOne({
      incidentId: new Types.ObjectId(incident.id),
    }).lean();
    if (!m) return;
    const r = leanToDto<Record<string, unknown>>(m as Record<string, unknown>);
    const retained: RetainInput = {
      applicationId: String(r.applicationId),
      applicationName: String(r.applicationName),
      incidentId: incident.id,
      incidentNumber: incident.number,
      fingerprint: String(r.fingerprint ?? incident.fingerprint),
      category: incident.category,
      problem: String(r.description ?? incident.title),
      errorSignature: String(r.errorSignature ?? ''),
      rootCause: String(r.rootCause ?? incident.rootCause ?? ''),
      confirmedRootCause: (r.confirmedRootCause as string | null) ?? null,
      evidenceSummary: String(r.evidenceSummary ?? ''),
      keyLogLines: [],
      actionId: (r.recoveryAction as RetainInput['actionId']) ?? null,
      approvalDecision: null,
      outcome: r.outcome as RetainInput['outcome'],
      executionStatus: String(r.executionStatus ?? ''),
      verification: (r.verification as RetainInput['verification']) ?? {
        before: null,
        after: null,
      },
      resolutionTimeMs: (r.resolutionTimeMs as number | null) ?? null,
      confidence: (r.confidence as number | null) ?? null,
      occurredAt: incident.detectedAt,
    };
    await applyFeedback(memoryEngine, retained, feedback);
  }

  // ── Monitoring + detection ───────────────────────────────────────────────
  let rules: DetectionRules = defaultDetectionRules(env.DEMO_MODE);
  const refreshRules = async () => {
    rules = (await services.config.get()).detection;
  };
  const detection = new DetectionEngine({ repo: detectionRepo, rules: () => rules });
  const detectionAgent = new DetectionAgent(detection, bus, (err) =>
    logger.warn({ err: (err as Error).message }, 'detection failed'),
  );
  detectionAgent.attach();
  // A verified recovery starts a fresh detection window, so the next failure's start time and
  // deploy correlation are not polluted by breaches from the incident that was just fixed.
  bus.on(DOMAIN_EVENTS.INCIDENT_TRANSITIONED, (p) => {
    const t = p as { incident: Incident; to: string };
    if ((t.to === 'RESOLVED' || t.to === 'MONITORING') && t.incident.applicationId)
      detection.forget(t.incident.applicationId);
  });

  const lastMetricId = new Map<string, string>();
  const monitoring: MonitoringEngine = new MonitoringEngine({
    probe: httpProbe,
    metrics: {
      async recordMetric(m) {
        const id = await storeMetric(m);
        lastMetricId.set(m.applicationId, id);
        await ApplicationModel.updateOne(
          { _id: m.applicationId },
          {
            $set: {
              lastCheckedAt: new Date(m.timestamp),
              status: metricStatusToHealth(m.status),
              latest: {
                responseTime: m.responseTime,
                errorRate: m.errorRate,
                cpuUsage: m.cpuUsage,
                memoryUsage: m.memoryUsage,
              },
            },
          },
        );
      },
    },
    logs: {
      recordLogs: (logs) => storeLogs(logs, (n) => void recordRedactions(n)).then(() => undefined),
    },
  });
  new MonitoringAgent(monitoring, bus, {
    onMetricBroadcast: (m) => {
      const id = lastMetricId.get(m.applicationId);
      if (id) broadcaster.broadcast(SOCKET_EVENTS.METRIC_NEW, { ...m, id });
    },
    onLogs: (logs) =>
      void detectionAgent
        .handleLogs(logs)
        .catch((err: unknown) =>
          logger.warn({ err: (err as Error).message }, 'log detection failed'),
        ),
    onError: (id, err) =>
      logger.debug({ applicationId: id, err: (err as Error).message }, 'probe error'),
  });
  bus.on('app.health_changed', (p) => {
    const c = p as { applicationId: string; name: string; from: string; to: string; at: string };
    broadcaster.broadcast(SOCKET_EVENTS.APP_HEALTH_CHANGED, c as never);
  });

  async function toMonitored(id: string): Promise<MonitoredApp> {
    const a = await ApplicationModel.findById(id).lean();
    if (!a) throw new Error('Application not found');
    const authHeader = await services.applications.getAuthHeader(id).catch(() => null);
    return {
      id,
      name: a.name,
      baseUrl: a.baseUrl,
      environment: a.environment,
      monitoringIntervalMs: a.monitoringIntervalMs ?? undefined,
      healthEndpoint: a.healthEndpoint ?? '/health',
      endpoints: (a.endpoints as string[]) ?? [],
      authHeader: authHeader ?? undefined,
    };
  }

  // ShopNest logs + deployments (pull path through the signed control API).
  let collector: ShopNestCollector | null = null;
  const getCollector = async () => {
    const id = await resolveDemoAppId();
    if (!id) return null;
    if (!collector || collector['app'].id !== id) {
      const a = await ApplicationModel.findById(id).select('name').lean();
      collector = new ShopNestCollector(transport, { id, name: a?.name ?? 'checkout-api' });
    }
    return collector;
  };
  const simulation = createSimulation({
    control,
    collector: getCollector,
    demoAppId: resolveDemoAppId,
    detection,
  });

  const worker: Worker = createWorker({
    logger,
    concurrency: 2,
    handlers: {
      [INVESTIGATE_JOB]: async (job) => {
        const p = job.payload as {
          incidentId: string;
          memoryMode: 'ON' | 'OFF';
          lifecycle: boolean;
        };
        await orchestrator.investigate(p.incidentId, p.memoryMode, p.lifecycle);
      },
      [RETAIN_JOB]: async (job) => {
        await memoryEngine.replayRetain(job.payload as never);
      },
    },
  });

  /** Keeps the monitoring registry in step with the DB (apps added/removed or the DB reseeded). */
  const known = new Set<string>();
  async function syncApps(): Promise<void> {
    const apps = await ApplicationModel.find().select('_id status').lean();
    const ids = new Set(apps.map((a) => String(a._id)));
    for (const id of [...known]) {
      if (!ids.has(id)) {
        monitoring.unregister(id);
        detection.forget(id);
        known.delete(id);
        demoAppId = null;
      }
    }
    for (const a of apps) {
      const id = String(a._id);
      if (known.has(id) || monitoring.has(id)) {
        known.add(id);
        continue;
      }
      monitoring.register(await toMonitored(id), (a.status as never) ?? 'UNKNOWN');
      known.add(id);
      demoAppId = null;
    }
  }

  const timers: NodeJS.Timeout[] = [];
  const routers = [
    createApiRouter({ env, services, rateLimit: d.rateLimit }),
    createLeadRouter({
      jwtSecret: env.JWT_SECRET,
      services,
      orchestrator,
      ai,
      memory: memoryEngine,
      registry,
      monitoring,
      simulation,
      embeddingProvider:
        embeddings.constructor.name === 'HashEmbeddingProvider' ? 'hash' : env.EMBEDDING_PROVIDER,
      vectorSearch: env.VECTOR_SEARCH_ENABLED,
      rateLimit: d.rateLimit,
    }),
  ];

  return {
    routers,
    services,
    orchestrator,
    monitoring,
    async start() {
      await refreshRules().catch(() => undefined);
      await syncApps();
      monitoring.start();
      worker.start();
      const pollMs = env.DEMO_MODE ? 3_000 : 15_000;
      timers.push(
        setInterval(() => {
          void getCollector()
            .then(async (c) => {
              if (!c) return;
              const logs = await c.pollLogs();
              if (logs.length) await monitoring.acceptLogs(logs);
            })
            .catch((err: unknown) =>
              logger.debug({ err: (err as Error).message }, 'log poll failed'),
            );
        }, pollMs),
        setInterval(() => void simulation.syncDeployments().catch(() => undefined), pollMs * 3),
        setInterval(() => void healingApprovals.expireStale().catch(() => undefined), 30_000),
        setInterval(() => void refreshRules().catch(() => undefined), 15_000),
        setInterval(
          () =>
            void syncApps().catch((err: unknown) =>
              logger.warn({ err: (err as Error).message }, 'app sync failed'),
            ),
          5_000,
        ),
      );
      for (const t of timers) t.unref();
      void simulation.syncDeployments().catch(() => undefined);
      logger.info(
        {
          apps: known.size,
          ai: ai.providerName,
          memory: hindsight ? 'hindsight (configured)' : 'local-fallback',
        },
        'phoenix runtime started',
      );
    },
    async stop() {
      for (const t of timers) clearInterval(t);
      monitoring.stop();
      await worker.stop(10_000);
    },
  };
}

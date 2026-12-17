/**
 * Simulation: Phoenix triggers real faults in ShopNest through the signed control API (spec §17).
 * It never creates incidents itself: they flow through monitoring → detection → orchestrator.
 */
import type { DemoState, TriggerSimulationInput } from '@phoenix/shared';
import type { DetectionEngine } from '../engines/detectionEngine';
import type { ShopNestCollector } from '../integrations/monitoring/shopNestCollector';
import { ApplicationModel, DeploymentEventModel } from '../models';

export interface Simulation {
  trigger(input: TriggerSimulationInput): Promise<DemoState>;
  reset(): Promise<{ state: DemoState }>;
  state(): Promise<DemoState>;
  syncDeployments(): Promise<number>;
}

export function createSimulation(deps: {
  control: {
    injectFault(
      s: TriggerSimulationInput['scenario'],
      stubborn: boolean,
      intensity: number,
    ): Promise<DemoState>;
    reset(): Promise<DemoState>;
    state(): Promise<DemoState>;
  };
  collector: () => Promise<ShopNestCollector | null>;
  demoAppId: () => Promise<string | null>;
  detection: DetectionEngine;
}): Simulation {
  const syncDeployments = async (): Promise<number> => {
    const [collector, appId] = await Promise.all([deps.collector(), deps.demoAppId()]);
    if (!collector || !appId) return 0;
    const deployments = await collector.fetchDeployments();
    let n = 0;
    for (const dpl of deployments) {
      const res = await DeploymentEventModel.updateOne(
        { applicationId: appId, version: dpl.version, deployedAt: new Date(dpl.deployedAt) },
        {
          $set: {
            previousVersion: dpl.previousVersion,
            status: dpl.status,
            notes: dpl.notes,
            deployedBy: 'shopnest-ci',
          },
        },
        { upsert: true },
      );
      n += res.upsertedCount;
    }
    return n;
  };
  return {
    async trigger(input) {
      const state = await deps.control.injectFault(
        input.scenario,
        input.stubborn ?? false,
        input.intensity ?? 1,
      );
      await syncDeployments();
      return state;
    },
    async reset() {
      const state = await deps.control.reset();
      const appId = await deps.demoAppId();
      if (appId) deps.detection.forget(appId);
      await syncDeployments();
      return { state };
    },
    state: () => deps.control.state(),
    syncDeployments,
  };
}

/** The ShopNest application is the one whose base URL points at DEMO_APP_URL. */
export async function findDemoAppId(demoAppUrl: string): Promise<string | null> {
  const origin = new URL(demoAppUrl).origin;
  const apps = await ApplicationModel.find().select('baseUrl').lean();
  const hit = apps.find((a) => {
    try {
      return new URL(a.baseUrl).origin === origin;
    } catch {
      return false;
    }
  });
  return hit ? String(hit._id) : null;
}

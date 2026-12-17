import {
  DEFAULTS,
  systemConfigSchema,
  type ActionId,
  type ActionMode,
  type SystemConfig,
  type updateSystemConfigSchema,
} from '@phoenix/shared';
import type { z } from 'zod';
import { SystemConfigurationModel } from '../models/system';

type UpdateInput = z.infer<typeof updateSystemConfigSchema>;

const DEFAULT_ACTION_MODES: Partial<Record<ActionId, ActionMode>> = {
  RESTART_SERVICE: 'AUTOMATIC',
  RETRY_API: 'AUTOMATIC',
  ROLLBACK_DEPLOYMENT: 'HUMAN_APPROVAL',
  RESTORE_CONFIGURATION: 'HUMAN_APPROVAL',
  WORKER_RECOVERY: 'AUTOMATIC',
  SCALE_OR_DROP_CACHE: 'HUMAN_APPROVAL',
};

export function defaultSystemConfig(demoMode: boolean): SystemConfig {
  const d = DEFAULTS.detection;
  return {
    detection: {
      errorRatePct: d.errorRatePct,
      latencyMs: d.latencyMs,
      cpuPct: d.cpuPct,
      memoryPct: d.memoryPct,
      repeatedExceptions: d.repeatedExceptions,
      exceptionWindowMs: d.exceptionWindowMs,
      breachesK: d.breachesK,
      windowN: d.windowN,
      cooldownMs: demoMode ? d.cooldownMs.demo : d.cooldownMs.default,
    },
    safety: { allowAutomaticInProd: false, actionModes: { ...DEFAULT_ACTION_MODES }, disabledActions: [] },
    notifications: { emailEnabled: false, webhookEnabled: false },
  };
}

/** SystemConfiguration singleton (key `global`), created with defaults on first read. */
export class ConfigService {
  constructor(private readonly demoMode: boolean) {}

  async get(): Promise<SystemConfig> {
    const defaults = defaultSystemConfig(this.demoMode);
    const doc = await SystemConfigurationModel.findOneAndUpdate(
      { key: 'global' },
      { $setOnInsert: { key: 'global', ...defaults } },
      { upsert: true, returnDocument: 'after' },
    ).lean();
    return systemConfigSchema.parse({
      detection: { ...defaults.detection, ...(doc?.detection as object) },
      safety: { ...defaults.safety, ...(doc?.safety as object) },
      notifications: { ...defaults.notifications, ...(doc?.notifications as object) },
    });
  }

  /** Merges a validated partial update. Returns the new config and the changed sections. */
  async update(input: UpdateInput, actor: string): Promise<{ config: SystemConfig; changed: string[] }> {
    const current = await this.get();
    const next: SystemConfig = {
      detection: { ...current.detection, ...(input.detection ?? {}) },
      safety: {
        ...current.safety,
        ...(input.safety ?? {}),
        actionModes: { ...current.safety.actionModes, ...(input.safety?.actionModes ?? {}) },
      },
      notifications: { ...current.notifications, ...(input.notifications ?? {}) },
    };
    const validated = systemConfigSchema.parse(next);
    if (validated.detection.breachesK > validated.detection.windowN) {
      throw Object.assign(new Error('breachesK must be <= windowN'), { validation: true });
    }
    await SystemConfigurationModel.updateOne(
      { key: 'global' },
      { $set: { ...validated, updatedBy: actor } },
      { upsert: true },
    );
    const changed = (['detection', 'safety', 'notifications'] as const).filter((k) => input[k] !== undefined);
    return { config: validated, changed };
  }
}

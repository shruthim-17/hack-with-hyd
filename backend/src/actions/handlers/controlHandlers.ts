import type { ControlResult } from '../ports';
import type { ActionHandler, HandlerResult } from '../types';

const ensureOk = (result: ControlResult, what: string): HandlerResult => {
  if (!result.ok) throw new Error(`${what} failed: ${result.message}`);
  return {
    message: result.message || `${what} completed`,
    details: result.state ? { state: result.state } : undefined,
  };
};

export const restartServiceHandler: ActionHandler = async (ctx, signal) =>
  ensureOk(await ctx.control.restart(ctx.applicationId, signal), 'Service restart');

export const rollbackDeploymentHandler: ActionHandler = async (ctx, signal) => {
  const target = ctx.controlState?.previousVersion ?? null;
  const result = ensureOk(
    await ctx.control.rollback(ctx.applicationId, target, signal),
    'Deployment rollback',
  );
  return {
    ...result,
    details: {
      ...result.details,
      fromVersion: ctx.controlState?.currentVersion ?? null,
      toVersion: target,
    },
  };
};

export const restoreConfigurationHandler: ActionHandler = async (ctx, signal) =>
  ensureOk(await ctx.control.restoreConfig(ctx.applicationId, signal), 'Configuration restore');

export const workerRecoveryHandler: ActionHandler = async (ctx, signal) =>
  ensureOk(await ctx.control.restartWorker(ctx.applicationId, signal), 'Worker restart');

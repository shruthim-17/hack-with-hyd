import type { ActionHandler } from '../types';

/** MANUAL_ONLY actions never execute from Phoenix; the UI shows the runbook instead. */
export const manualOnlyHandler: ActionHandler = async () => {
  throw new Error('This action is MANUAL_ONLY: follow the runbook; Phoenix will not execute it.');
};

import { z } from 'zod';
import { FAULT_SCENARIOS } from '../constants/enums';
import { objectIdSchema } from './common';

export const scenarioSchema = z.object({
  id: z.enum(FAULT_SCENARIOS),
  name: z.string(),
  description: z.string(),
  expectedCategory: z.string(),
  fixedBy: z.array(z.string()),
});
export type Scenario = z.infer<typeof scenarioSchema>;

export const triggerSimulationSchema = z.strictObject({
  scenario: z.enum(FAULT_SCENARIOS),
  applicationId: objectIdSchema.optional(),
  /** First fix attempt fails verification (demonstrates escalation). */
  stubborn: z.boolean().default(false),
  intensity: z.number().min(0).max(1).default(1),
});
export type TriggerSimulationInput = z.input<typeof triggerSimulationSchema>;

/** Body Phoenix sends to demo-app POST /control/fault (HMAC-signed). */
export const controlFaultSchema = z.strictObject({
  scenario: z.enum(FAULT_SCENARIOS),
  stubborn: z.boolean().default(false),
  intensity: z.number().min(0).max(1).default(1),
});
export type ControlFaultInput = z.input<typeof controlFaultSchema>;

/** GET /control/state response from the demo app. */
export const demoStateSchema = z.object({
  version: z.string(),
  previousVersion: z.string().nullable(),
  activeFaults: z.array(z.enum(FAULT_SCENARIOS)),
  stubborn: z.boolean(),
  configVersion: z.string(),
  workerHealthy: z.boolean(),
  startedAt: z.string(),
});
export type DemoState = z.infer<typeof demoStateSchema>;

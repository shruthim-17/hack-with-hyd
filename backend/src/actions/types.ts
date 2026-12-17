import type {
  ActionDefinition,
  Category,
  Environment,
  IncidentStatus,
} from '@phoenix/shared';
import type { AttemptSummary, DemoControlClient, DemoControlState, Sleep } from './ports';

/** Facts the policy and preconditions are evaluated against. Built server-side, never by the AI. */
export interface ActionContext {
  incidentId: string;
  incidentNumber: string;
  applicationId: string;
  applicationName: string;
  environment: Environment;
  category: Category;
  incidentStatus: IncidentStatus;
  /** Live demo-app state (null if it could not be read). */
  controlState: DemoControlState | null;
  /** Every prior recovery attempt for THIS incident. */
  priorAttempts: AttemptSummary[];
  /** Last execution time of each action on this application (any incident), for cooldowns. */
  lastExecutedAt: Partial<Record<ActionDefinition['id'], string>>;
  now: Date;
}

export interface PreconditionResult {
  ok: boolean;
  reason: string;
}

export interface HandlerContext extends ActionContext {
  control: DemoControlClient;
  sleep: Sleep;
  /** Injected randomness for jitter (tests pass a constant). */
  random: () => number;
}

export interface HandlerResult {
  message: string;
  details?: Record<string, unknown>;
}

export type ActionHandler = (ctx: HandlerContext, signal: AbortSignal) => Promise<HandlerResult>;

/** Full registry entry: the serialisable shared definition plus server-only behaviour (spec §11.1). */
export interface RegisteredAction extends ActionDefinition {
  preconditions: (ctx: ActionContext) => PreconditionResult;
  handler: ActionHandler;
  /** Human runbook shown for MANUAL_ONLY or escalated cases. */
  runbook: string[];
}

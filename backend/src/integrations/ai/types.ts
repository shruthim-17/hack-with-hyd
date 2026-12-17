import type {
  ActionId,
  AISource,
  Category,
  InvestigationOutput,
  MemoryRecall,
  Severity,
} from '@phoenix/shared';

/** Evidence loaded from the DB for one incident. All ids are DB ids; refs are `<kind>:<id>`. */
export interface InvestigationLog {
  id: string;
  timestamp: string;
  level: string;
  service: string;
  message: string;
  /** Already flagged by the ingest prompt-guard (optional; the prompt builder re-checks). */
  suspicious?: boolean;
}
export interface InvestigationMetric {
  id: string;
  timestamp: string;
  responseTime: number | null;
  errorRate: number | null;
  cpuUsage: number | null;
  memoryUsage: number | null;
  status: string;
  statusCode?: number | null;
  endpoint?: string;
}
export interface InvestigationDeployment {
  id: string;
  version: string;
  previousVersion: string | null;
  status: string;
  notes: string;
  deployedAt: string;
}
export interface InvestigationConfigChange {
  id: string;
  key: string;
  summary: string;
  changedAt: string;
}

export interface InvestigationContext {
  incident: {
    id: string;
    number: string;
    applicationId: string;
    applicationName: string;
    title: string;
    description: string;
    category?: Category;
    severity?: Severity;
    fingerprint: string;
    detectedAt: string;
    failureStartedAt?: string | null;
  };
  logs: InvestigationLog[];
  metrics: InvestigationMetric[];
  deployments: InvestigationDeployment[];
  configChanges: InvestigationConfigChange[];
  /** Server-computed list of currently permitted actions. The AI may only choose from these. */
  allowedActions: readonly ActionId[];
  /** Actions whose policy needs human approval (backend policy still decides). */
  approvalRequiredActions?: readonly ActionId[];
  /** Recall result (null when Memory is OFF). */
  memory: MemoryRecall | null;
}

export interface ChatRequest {
  system: string;
  user: string;
  /** Present on the single repair retry. */
  repair?: { previous: string; issues: string };
}
export interface ChatResponse {
  text: string;
  model: string;
  tokens: { input: number; output: number } | null;
}

/** An LLM behind one interface (Groq primary, Gemini/OpenAI optional). */
export interface LLMProvider {
  readonly name: Exclude<AISource, 'fallback'>;
  readonly model: string;
  complete(req: ChatRequest, signal: AbortSignal): Promise<ChatResponse>;
}

export type AIErrorKind =
  | 'timeout'
  | 'transient'
  | 'invalid_output'
  | 'model_error'
  | 'auth'
  | 'circuit_open'
  | 'unknown';

export class AIProviderError extends Error {
  constructor(
    readonly kind: AIErrorKind,
    message: string,
    /** Raw model text, when the provider reported a failed generation (e.g. Groq json_validate_failed). */
    readonly failedGeneration?: string,
  ) {
    super(message);
    this.name = 'AIProviderError';
  }
}

export interface AIRunResult {
  output: InvestigationOutput;
  provider: AISource;
  model: string | null;
  latencyMs: number;
  tokens: { input: number; output: number } | null;
  droppedFacts: number;
  suspiciousLines: number;
  fallbackReason: string | null;
  repaired: boolean;
}

/** Text redactor port. backend-core's `security/redact` should be injected in production. */
export interface Redactor {
  redact(text: string): { text: string; count: number };
}

/** Port to confirm evidence refs exist in the DB (in addition to the refs loaded in context). */
export interface EvidenceRepo {
  existing(refs: readonly string[]): Promise<Set<string>>;
}

export interface Clock {
  now(): number;
}
export const systemClock: Clock = { now: () => Date.now() };
export type Sleep = (ms: number) => Promise<void>;
export const realSleep: Sleep = (ms) => new Promise((r) => setTimeout(r, ms));

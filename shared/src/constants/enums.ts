/** Core enums shared by every package. Single source of truth (spec §5, §9, §11). */

export const ROLES = ['ADMIN', 'DEVOPS', 'VIEWER'] as const;
export type Role = (typeof ROLES)[number];
/** Higher number = more privilege. Used for `requiredRole <= role` checks. */
export const ROLE_RANK: Record<Role, number> = { VIEWER: 0, DEVOPS: 1, ADMIN: 2 };
export const roleAtLeast = (role: Role, required: Role): boolean =>
  ROLE_RANK[role] >= ROLE_RANK[required];

export const ENVIRONMENTS = ['dev', 'staging', 'prod', 'demo'] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

export const SEVERITIES = ['P0', 'P1', 'P2', 'P3'] as const;
export type Severity = (typeof SEVERITIES)[number];
export const SEVERITY_LABEL: Record<Severity, string> = {
  P0: 'CRITICAL',
  P1: 'HIGH',
  P2: 'MEDIUM',
  P3: 'LOW',
};

export const CATEGORIES = [
  'DATABASE',
  'DEPLOYMENT',
  'CONFIGURATION',
  'AVAILABILITY',
  'HTTP_ERRORS',
  'LATENCY',
  'CPU',
  'MEMORY',
  'WORKER',
  'UNKNOWN',
] as const;
export type Category = (typeof CATEGORIES)[number];

export const APP_HEALTH = ['HEALTHY', 'DEGRADED', 'UNHEALTHY', 'UNKNOWN'] as const;
export type AppHealth = (typeof APP_HEALTH)[number];

export const INCIDENT_STATUSES = [
  'DETECTED',
  'INVESTIGATING',
  'IDENTIFIED',
  'AWAITING_APPROVAL',
  'MITIGATING',
  'MONITORING',
  'RESOLVED',
  'CLOSED',
  'ESCALATED',
] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

/**
 * Legal status transitions (spec §9). `incidentResponseEngine.transition` must reject anything else.
 * RESOLVED is only reachable from MONITORING (i.e. after verification).
 */
export const ALLOWED_TRANSITIONS: Record<IncidentStatus, readonly IncidentStatus[]> = {
  DETECTED: ['INVESTIGATING'],
  INVESTIGATING: ['IDENTIFIED', 'ESCALATED'],
  IDENTIFIED: ['AWAITING_APPROVAL', 'MITIGATING', 'ESCALATED'],
  AWAITING_APPROVAL: ['MITIGATING', 'ESCALATED'],
  MITIGATING: ['MONITORING', 'ESCALATED'],
  MONITORING: ['RESOLVED', 'ESCALATED'],
  RESOLVED: ['CLOSED'],
  ESCALATED: ['INVESTIGATING', 'MITIGATING', 'CLOSED'],
  CLOSED: [],
};
export const isAllowedTransition = (from: IncidentStatus, to: IncidentStatus): boolean =>
  ALLOWED_TRANSITIONS[from].includes(to);
export const OPEN_INCIDENT_STATUSES: readonly IncidentStatus[] = INCIDENT_STATUSES.filter(
  (s) => s !== 'RESOLVED' && s !== 'CLOSED',
);

export const ACTION_IDS = [
  'RESTART_SERVICE',
  'RETRY_API',
  'ROLLBACK_DEPLOYMENT',
  'RESTORE_CONFIGURATION',
  'WORKER_RECOVERY',
  'SCALE_OR_DROP_CACHE',
] as const;
export type ActionId = (typeof ACTION_IDS)[number];

export const RISK_LEVELS = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

export const ACTION_MODES = ['AUTOMATIC', 'HUMAN_APPROVAL', 'MANUAL_ONLY'] as const;
export type ActionMode = (typeof ACTION_MODES)[number];

export const RECOVERY_OUTCOMES = ['SUCCESS', 'FAILED', 'REJECTED', 'ESCALATED'] as const;
export type RecoveryOutcome = (typeof RECOVERY_OUTCOMES)[number];

export const EXECUTION_STATUSES = [
  'PENDING',
  'RUNNING',
  'SUCCEEDED',
  'FAILED',
  'TIMED_OUT',
  'BLOCKED',
] as const;
export type ExecutionStatus = (typeof EXECUTION_STATUSES)[number];

export const APPROVAL_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'EXPIRED'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

export const AI_SOURCES = ['groq', 'gemini', 'openai', 'fallback'] as const;
export type AISource = (typeof AI_SOURCES)[number];

export const EMBEDDING_PROVIDERS = ['gemini', 'openai', 'local', 'hash'] as const;
export type EmbeddingProviderName = (typeof EMBEDDING_PROVIDERS)[number];

export const INVESTIGATION_STEPS = [
  'collecting_evidence',
  'analysing_logs',
  'querying_memory',
  'reasoning',
  'validating',
  'done',
] as const;
export type InvestigationStep = (typeof INVESTIGATION_STEPS)[number];

/** The 11 lifecycle stages rendered by the Flight Path (spec §1, §15.5). */
export const LIFECYCLE_STAGES = [
  'MONITOR',
  'DETECT',
  'INVESTIGATE',
  'ROOT_CAUSE',
  'MEMORY',
  'INCIDENT',
  'RECOMMEND',
  'POLICY',
  'EXECUTE',
  'VERIFY',
  'LEARN',
] as const;
export type LifecycleStage = (typeof LIFECYCLE_STAGES)[number];

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error', 'fatal'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export const FAULT_SCENARIOS = [
  'SERVER_UNAVAILABLE',
  'HTTP_500',
  'SLOW_API',
  'HIGH_CPU',
  'HIGH_MEMORY',
  'DB_TIMEOUT',
  'INVALID_CONFIG',
  'FAILED_DEPLOYMENT',
] as const;
export type FaultScenario = (typeof FAULT_SCENARIOS)[number];

export const NOTIFICATION_TYPES = [
  'CRITICAL_INCIDENT',
  'INVESTIGATION_COMPLETE',
  'APPROVAL_REQUIRED',
  'ACTION_EXECUTED',
  'RECOVERY_SUCCEEDED',
  'RECOVERY_FAILED',
  'INCIDENT_ESCALATED',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export const SECRET_NAMES = [
  'GROQ_API_KEY',
  'HINDSIGHT_API_KEY',
  'GEMINI_API_KEY',
  'OPENAI_API_KEY',
  'DEMO_APP_CONTROL_KEY',
  'SMTP_PASSWORD',
  'WEBHOOK_TOKEN',
] as const;
export type SecretName = (typeof SECRET_NAMES)[number];

/** Where incident memory lives. Hindsight is primary; local cosine is a labelled fallback only. */
export const MEMORY_BACKENDS = ['hindsight', 'local-fallback'] as const;
export type MemoryBackend = (typeof MEMORY_BACKENDS)[number];

/** Memory ON = Hindsight recall feeds the investigation; OFF = investigation without recall. */
export const MEMORY_MODES = ['ON', 'OFF'] as const;
export type MemoryMode = (typeof MEMORY_MODES)[number];

/** Groq models (OpenAI-compatible API). */
export const GROQ_MODELS = { primary: 'openai/gpt-oss-120b', alternate: 'qwen/qwen3-32b' } as const;

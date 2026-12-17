/**
 * Ports implemented by other backend modules and injected into `createApiRouter(deps)`.
 * Core routes delegate to these; they are never implemented with mock data here.
 */
import type {
  Approval,
  Application,
  FeedbackInput,
  Incident,
  IncidentStatus,
  LearnedRunbook,
  LearningCurve,
  MemoryRecall,
  MemoryRecord,
  MemorySearchInput,
  MemoryStatistics,
  Paginated,
  Category,
  RecoveryOutcome,
} from '@phoenix/shared';
import type { AuthUser } from '../middleware/types';

/** Implemented by the healing engine (approve executes the action after server-side checks). */
export interface ApprovalPort {
  approve(approvalId: string, actor: AuthUser, note?: string, requestId?: string): Promise<Approval>;
  reject(approvalId: string, actor: AuthUser, reason: string, requestId?: string): Promise<Approval>;
}

export interface MemoryListQuery {
  page: number;
  limit: number;
  category?: Category;
  outcome?: RecoveryOutcome;
  applicationId?: string;
}

/** Implemented by the memory engine (Hindsight + Mongo mirror fallback). */
export interface MemoryPort {
  list(q: MemoryListQuery): Promise<Paginated<MemoryRecord>>;
  get(id: string): Promise<MemoryRecord | null>;
  search(input: MemorySearchInput & { topK: number }): Promise<MemoryRecall>;
  statistics(): Promise<MemoryStatistics>;
  runbook(applicationId: string, opts?: { refresh?: boolean }): Promise<LearnedRunbook>;
  learningCurve(incidentId: string): Promise<LearningCurve>;
  similar(incidentId: string): Promise<MemoryRecall>;
}

/** Called after feedback is stored so memory can be corrected/re-retained (spec §13). */
export interface LearningHook {
  onFeedback(incident: Incident, feedback: FeedbackInput, actor: AuthUser): Promise<void>;
}

/** The incident state machine (incidentResponseEngine). Used for close when provided. */
export interface IncidentTransitionPort {
  transition(incidentId: string, to: IncidentStatus, reason: string, actor: string): Promise<Incident>;
}

/** Lifecycle hooks for applications (e.g. create the Hindsight bank on registration). */
export interface ApplicationHooks {
  onCreated?(app: Application): Promise<void>;
  onDeleted?(app: Application): Promise<void>;
}

/** Optional outbound email (nodemailer) used for critical notifications. */
export interface EmailPort {
  send(subject: string, text: string): Promise<void>;
}

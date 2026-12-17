import type { Incident, SecretName } from '@phoenix/shared';
import { effectiveAiProvider, type Env } from '../config/env';
import type { Logger } from '../middleware/logger';
import type { SecretVault } from '../security/secretVault';
import type { Broadcaster } from '../sockets/broadcaster';
import { AnalyticsService } from './analyticsService';
import { ApplicationService } from './applicationService';
import { ApprovalService } from './approvalService';
import { AuthService } from './authService';
import { ConfigService } from './configService';
import { IncidentService } from './incidentService';
import { NotificationService } from './notificationService';
import type {
  ApplicationHooks,
  ApprovalPort,
  EmailPort,
  IncidentTransitionPort,
  LearningHook,
  MemoryPort,
} from './ports';
import { SecurityService } from './securityService';
import { UserService } from './userService';

export * from './ports';
export * from './auditService';
export * from './authService';
export * from './tokenService';
export * from './notificationService';
export * from './configService';
export * from './securityService';
export * from './keyRotationService';
export * from './incidentService';
export * from './applicationService';
export * from './approvalService';
export * from './analyticsService';
export * from './userService';
export * from './pagination';

export interface CorePorts {
  approvals?: ApprovalPort;
  memory?: MemoryPort;
  learning?: LearningHook;
  transitions?: IncidentTransitionPort;
  applicationHooks?: ApplicationHooks;
  email?: EmailPort;
  onIncidentCreated?: (incident: Incident) => Promise<void>;
}

export interface CoreServiceDeps {
  env: Env;
  vault: SecretVault;
  broadcaster: Broadcaster;
  logger?: Logger;
  ports?: CorePorts;
  /** Tests only: skip DNS/SSRF validation of application base URLs. */
  skipUrlCheck?: boolean;
  /** Override bcrypt cost (tests use a lower cost for speed; production is always 12). */
  bcryptCost?: number;
}

export interface CoreServices {
  auth: AuthService;
  users: UserService;
  applications: ApplicationService;
  incidents: IncidentService;
  approvals: ApprovalService;
  analytics: AnalyticsService;
  security: SecurityService;
  notifications: NotificationService;
  config: ConfigService;
  memory?: MemoryPort;
}

export function createCoreServices(deps: CoreServiceDeps): CoreServices {
  const { env, ports = {} } = deps;
  const config = new ConfigService(env.DEMO_MODE);
  const notifications = new NotificationService(deps.broadcaster, ports.email, async () => (await config.get()).notifications.emailEnabled);
  const envSecrets: Partial<Record<SecretName, string | undefined>> = {
    GROQ_API_KEY: env.GROQ_API_KEY,
    HINDSIGHT_API_KEY: env.HINDSIGHT_API_KEY,
    GEMINI_API_KEY: env.GEMINI_API_KEY,
    OPENAI_API_KEY: env.OPENAI_API_KEY,
    DEMO_APP_CONTROL_KEY: env.DEMO_APP_CONTROL_KEY,
  };
  return {
    auth: new AuthService({
      jwtSecret: env.JWT_SECRET,
      bcryptCost: env.NODE_ENV === 'production' ? 12 : (deps.bcryptCost ?? 12),
    }),
    users: new UserService(),
    applications: new ApplicationService({
      allowedHosts: env.MONITOR_ALLOWED_HOSTS,
      hooks: ports.applicationHooks,
      skipUrlCheck: deps.skipUrlCheck && env.NODE_ENV === 'test',
    }),
    incidents: new IncidentService({
      broadcaster: deps.broadcaster,
      notifications,
      learning: ports.learning,
      transitions: ports.transitions,
      onCreated: ports.onIncidentCreated,
    }),
    approvals: new ApprovalService(ports.approvals),
    analytics: new AnalyticsService(),
    security: new SecurityService({
      vault: deps.vault,
      fallbackMode: () => effectiveAiProvider(env) === 'fallback',
      envEncrypted: () => Boolean(process.env.DOTENV_PUBLIC_KEY),
      envSecrets,
    }),
    notifications,
    config,
    memory: ports.memory,
  };
}

import { z } from 'zod';
import { AI_SOURCES, EMBEDDING_PROVIDERS, GROQ_MODELS } from '@phoenix/shared';

const bool = z
  .enum(['true', 'false', '1', '0', ''])
  .optional()
  .transform((v) => v === 'true' || v === '1');
const csv = z
  .string()
  .optional()
  .transform((v) =>
    v
      ? v
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : [],
  );
const base64Key32 = z
  .string()
  .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64-encoded');
const optionalStr = z
  .string()
  .optional()
  .transform((v) => (v && v.length > 0 ? v : undefined));

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  DEMO_MODE: bool,
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  FRONTEND_URL: z.url().default('http://localhost:5173'),
  BACKEND_URL: z.url().default('http://localhost:4000'),
  MONGODB_URI: z.string().min(1),
  JWT_SECRET: z.string().min(32, 'must be at least 32 characters'),
  JWT_REFRESH_SECRET: z.string().min(32, 'must be at least 32 characters'),
  PHOENIX_MASTER_KEY: base64Key32,
  PHOENIX_MASTER_KEY_ID: z.string().min(1).default('kek-default'),
  PHOENIX_PREVIOUS_MASTER_KEY: base64Key32.optional().or(z.literal('').transform(() => undefined)),
  PHOENIX_PREVIOUS_MASTER_KEY_ID: optionalStr,
  AI_PROVIDER: z.enum(AI_SOURCES).default('fallback'),
  GROQ_API_KEY: optionalStr,
  GROQ_MODEL: z.string().default(GROQ_MODELS.primary),
  GROQ_ALT_MODEL: z.string().default(GROQ_MODELS.alternate),
  GROQ_BASE_URL: z.url().default('https://api.groq.com/openai/v1'),
  HINDSIGHT_URL: optionalStr.pipe(z.url().optional()),
  HINDSIGHT_API_KEY: optionalStr,
  GEMINI_API_KEY: optionalStr,
  GEMINI_MODEL: z.string().default('gemini-2.5-flash'),
  OPENAI_API_KEY: optionalStr,
  OPENAI_MODEL: z.string().default('gpt-4o-mini'),
  EMBEDDING_PROVIDER: z.enum(EMBEDDING_PROVIDERS).default('hash'),
  VECTOR_SEARCH_ENABLED: bool,
  MEMORY_MIN_SIMILARITY: z.coerce.number().min(0).max(1).default(0.75),
  DEMO_APP_URL: z.url().default('http://localhost:4100'),
  DEMO_APP_CONTROL_KEY: z.string().min(16),
  MONITOR_ALLOWED_HOSTS: csv,
  VERIFY_WINDOW_SECONDS: z.coerce.number().int().min(5).max(600).optional(),
  /** Per-application action cooldown override; defaults to 5s in DEMO_MODE/test, else each action's own. */
  COOLDOWN_SECONDS: z.coerce.number().int().min(0).max(3600).optional(),
  PROMETHEUS_URL: optionalStr,
  OTEL_EXPORTER_OTLP_ENDPOINT: optionalStr,
  SMTP_URL: optionalStr,
  LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
});
export type Env = z.infer<typeof envSchema>;

/**
 * Validates process.env and fails fast. Error messages list variable NAMES only, never values.
 */
export function parseEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues
      .map((i) => `  - ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${problems}\nSee .env.example.`);
  }
  const env = result.data;
  if (env.NODE_ENV === 'production' && env.JWT_SECRET === env.JWT_REFRESH_SECRET) {
    throw new Error(
      'Invalid environment configuration: JWT_SECRET and JWT_REFRESH_SECRET must differ.',
    );
  }
  return env;
}

/** Effective AI mode: falls back when the selected provider has no key (spec §25). */
export function effectiveAiProvider(env: Env): Env['AI_PROVIDER'] {
  if (env.AI_PROVIDER === 'groq' && !env.GROQ_API_KEY) return 'fallback';
  if (env.AI_PROVIDER === 'gemini' && !env.GEMINI_API_KEY) return 'fallback';
  if (env.AI_PROVIDER === 'openai' && !env.OPENAI_API_KEY) return 'fallback';
  return env.AI_PROVIDER;
}

let cached: Env | undefined;
export function getEnv(): Env {
  cached ??= parseEnv();
  return cached;
}
/** Test helper. */
export function resetEnvCache(): void {
  cached = undefined;
}

/** Configured memory backend. Reachability is checked at runtime; unreachable → local-fallback. */
export function configuredMemoryBackend(env: Env): 'hindsight' | 'local-fallback' {
  return env.HINDSIGHT_URL ? 'hindsight' : 'local-fallback';
}

/** Effective action cooldown override in ms (null = use each action's built-in cooldown). */
export function cooldownOverrideMs(
  env: Pick<Env, 'COOLDOWN_SECONDS' | 'DEMO_MODE' | 'NODE_ENV'>,
): number | null {
  if (env.COOLDOWN_SECONDS !== undefined) return env.COOLDOWN_SECONDS * 1000;
  return env.DEMO_MODE || env.NODE_ENV === 'test' ? 5_000 : null;
}

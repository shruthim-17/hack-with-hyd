import { z } from 'zod';

const configSchema = z.object({
  PHOENIX_URL: z.url({ protocol: /^https?$/ }),
  PHOENIX_INGEST_TOKEN: z.string().min(16, 'PHOENIX_INGEST_TOKEN must be at least 16 characters'),
  APPLICATION_ID: z.string().regex(/^[a-f0-9]{24}$/i, 'APPLICATION_ID must be a 24-char hex id'),
  SERVICE_NAME: z.string().min(1).max(120).default('host-agent'),
  INTERVAL_MS: z.coerce.number().int().min(5000).max(3_600_000).default(15_000),
  MAX_BACKOFF_MS: z.coerce.number().int().min(1000).max(600_000).default(60_000),
});
export type AgentConfig = z.infer<typeof configSchema>;

/** Parse config from env. Error messages never include the token value. */
export function loadConfig(env: Record<string, string | undefined>): AgentConfig {
  const parsed = configSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`invalid monitoring-agent config: ${problems}`);
  }
  return parsed.data;
}

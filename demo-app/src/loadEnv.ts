/**
 * Local dev only: copies the few ShopNest settings from the repo-root .env (decrypting dotenvx
 * values) without exposing Phoenix's other secrets or its PORT. In Docker, env comes from Compose.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const KEYS = ['DEMO_APP_CONTROL_KEY', 'OTEL_EXPORTER_OTLP_ENDPOINT'] as const;

export async function loadShopNestEnv(): Promise<void> {
  if (process.env.NODE_ENV === 'test') return;
  let dir = path.dirname(fileURLToPath(import.meta.url));
  let file: string | undefined;
  for (let i = 0; i < 5 && !file; i++) {
    const candidate = path.join(dir, '.env');
    if (existsSync(candidate)) file = candidate;
    dir = path.dirname(dir);
  }
  if (!file) return;
  try {
    const { config } = await import('@dotenvx/dotenvx');
    const scratch: Record<string, string> = {};
    config({ path: [file], processEnv: scratch, quiet: true });
    for (const k of KEYS) if (!process.env[k] && scratch[k]) process.env[k] = scratch[k];
  } catch {
    // dotenvx not installed (e.g. production image): rely on the runtime environment.
  }
}

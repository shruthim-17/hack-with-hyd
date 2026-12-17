/**
 * Loads env via dotenvx: decrypts encrypted values in .env using DOTENV_PRIVATE_KEY / .env.keys.
 * Import this first in server.ts. Never logs values. Walks up from this file (src or dist)
 * to the nearest .env, so it works in dev (tsx), bundled (dist) and from any cwd.
 */
import { config } from '@dotenvx/dotenvx';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

function findEnvFile(start: string): string | undefined {
  let dir = start;
  for (let i = 0; i < 6; i++) {
    const candidate = path.join(dir, '.env');
    if (existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return undefined;
}

if (process.env.NODE_ENV !== 'test') {
  const file = findEnvFile(path.dirname(fileURLToPath(import.meta.url)));
  if (file) config({ path: [file], quiet: true });
}

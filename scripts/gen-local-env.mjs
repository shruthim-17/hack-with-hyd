#!/usr/bin/env node
// Generates a local, git-ignored .env with fresh random secrets for development.
// Never prints secret values. Refuses to overwrite an existing .env.
import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';

const target = new URL('../.env', import.meta.url);
if (existsSync(target)) {
  console.log('.env already exists; leaving it untouched.');
  process.exit(0);
}
const rnd = (n = 32) => randomBytes(n).toString('base64');
const kid = `kek-${new Date().toISOString().slice(0, 7)}`;
const lines = {
  NODE_ENV: 'development',
  DEMO_MODE: 'true',
  PORT: '4000',
  FRONTEND_URL: 'http://localhost:5173',
  BACKEND_URL: 'http://localhost:4000',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/phoenix',
  JWT_SECRET: rnd(48),
  JWT_REFRESH_SECRET: rnd(48),
  PHOENIX_MASTER_KEY: rnd(32),
  PHOENIX_MASTER_KEY_ID: kid,
  AI_PROVIDER: 'fallback',
  EMBEDDING_PROVIDER: 'hash',
  VECTOR_SEARCH_ENABLED: 'false',
  MEMORY_MIN_SIMILARITY: '0.75',
  DEMO_APP_URL: 'http://localhost:4100',
  DEMO_APP_CONTROL_KEY: rnd(32),
  MONITOR_ALLOWED_HOSTS: 'localhost,127.0.0.1,demo-app',
  VERIFY_WINDOW_SECONDS: '15',
  LOG_LEVEL: 'info',
};
writeFileSync(
  target,
  Object.entries(lines)
    .map(([k, v]) => `${k}=${v}`)
    .join('\n') + '\n',
  { mode: 0o600 },
);
console.log(`Wrote .env with fresh random secrets (master key id ${kid}). Values not printed.`);
console.log('Optional: run `npm run env:encrypt` to encrypt it with dotenvx.');

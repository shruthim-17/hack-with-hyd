import { describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app';
import { parseEnv } from '../../src/config/env';

const env = parseEnv({
  NODE_ENV: 'test',
  MONGODB_URI: 'mongodb://127.0.0.1:1/test',
  JWT_SECRET: 'test-key-not-real-'.repeat(3),
  JWT_REFRESH_SECRET: 'test-refresh-not-real-'.repeat(3),
  PHOENIX_MASTER_KEY: Buffer.alloc(32, 1).toString('base64'),
  DEMO_APP_CONTROL_KEY: 'test-key-not-real-hmac',
});

describe('GET /api/health', () => {
  it('reports degraded when DB is down and FALLBACK mode without keys', async () => {
    const res = await request(createApp({ env, isDbUp: () => false })).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'degraded', db: 'down', aiMode: 'FALLBACK' });
  });
});

describe('parseEnv', () => {
  it('fails fast without printing values', () => {
    expect(() => parseEnv({ JWT_SECRET: 'short-secret-value' })).toThrow(/JWT_SECRET/);
    try {
      parseEnv({ JWT_SECRET: 'short-secret-value' });
    } catch (e) {
      expect((e as Error).message).not.toContain('short-secret-value');
    }
  });
});

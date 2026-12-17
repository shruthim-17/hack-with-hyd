import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { CONTROL_HEADERS } from '@phoenix/shared';
import { createDemoApp, type DemoApp } from '../src/app';
import { ControlVerifier, canonicalString, sha256Hex } from '../src/hmac';
import { TEST_KEY, signedGet, signedHeaders, signedPost } from './helpers';

let demo: DemoApp | undefined;
afterEach(() => demo?.close());

describe('control API HMAC', () => {
  it('builds the canonical string from timestamp, nonce, method, path and body hash', () => {
    expect(canonicalString('1', 'n', 'post', '/control/x', '{}')).toBe(`1.n.POST./control/x.${sha256Hex('{}')}`);
  });

  it('accepts a correctly signed request', async () => {
    demo = createDemoApp({ controlKey: TEST_KEY });
    const res = await signedGet(demo.app, '/control/state');
    expect(res.status).toBe(200);
    expect(res.body.version).toBe('v2.3.0');
  });

  it('rejects unsigned requests', async () => {
    demo = createDemoApp({ controlKey: TEST_KEY });
    const res = await request(demo.app).post('/control/reset');
    expect(res.status).toBe(401);
    expect(res.body.reason).toBe('MISSING_HEADERS');
  });

  it('rejects a bad signature (wrong key)', async () => {
    demo = createDemoApp({ controlKey: TEST_KEY });
    const res = await request(demo.app)
      .get('/control/state')
      .set(signedHeaders('GET', '/control/state', '', { key: 'some-other-key-not-real' }));
    expect(res.status).toBe(401);
    expect(res.body.reason).toBe('BAD_SIGNATURE');
  });

  it('rejects a tampered body', async () => {
    demo = createDemoApp({ controlKey: TEST_KEY });
    const signed = JSON.stringify({ scenario: 'SLOW_API' });
    const res = await request(demo.app)
      .post('/control/fault')
      .set(signedHeaders('POST', '/control/fault', signed))
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ scenario: 'SERVER_UNAVAILABLE' }));
    expect(res.status).toBe(401);
    expect(demo.faults.activeFaults).toEqual([]);
  });

  it('rejects a timestamp outside the 30s window', async () => {
    demo = createDemoApp({ controlKey: TEST_KEY });
    const res = await request(demo.app)
      .get('/control/state')
      .set(signedHeaders('GET', '/control/state', '', { timestamp: Date.now() - 31_000 }));
    expect(res.status).toBe(401);
    expect(res.body.reason).toBe('STALE_TIMESTAMP');
  });

  it('rejects a replayed nonce', async () => {
    demo = createDemoApp({ controlKey: TEST_KEY });
    const headers = signedHeaders('GET', '/control/state');
    expect((await request(demo.app).get('/control/state').set(headers)).status).toBe(200);
    const replay = await request(demo.app).get('/control/state').set(headers);
    expect(replay.status).toBe(401);
    expect(replay.body.reason).toBe('REPLAYED_NONCE');
  });

  it('disables the control API when no key is configured', async () => {
    demo = createDemoApp({ controlKey: undefined });
    const res = await signedGet(demo.app, '/control/state');
    expect(res.status).toBe(503);
  });

  it('signs the path including the query string', async () => {
    demo = createDemoApp({ controlKey: TEST_KEY });
    const path = '/control/logs?since=2026-01-01T00:00:00.000Z';
    const res = await request(demo.app).get(path).set(signedHeaders('GET', path));
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.logs)).toBe(true);
  });

  it('verifier rejects malformed signature header', () => {
    const v = new ControlVerifier(TEST_KEY);
    const r = v.verify({
      method: 'GET',
      originalUrl: '/control/state',
      rawBody: '',
      headers: {
        [CONTROL_HEADERS.timestamp]: String(Date.now()),
        [CONTROL_HEADERS.nonce]: 'abcdefgh1234',
        [CONTROL_HEADERS.signature]: 'zz',
      },
    });
    expect(r).toEqual({ ok: false, reason: 'BAD_SIGNATURE' });
  });

  it('signedPost helper works with JSON bodies', async () => {
    demo = createDemoApp({ controlKey: TEST_KEY });
    const res = await signedPost(demo.app, '/control/fault', { scenario: 'HTTP_500' });
    expect(res.status).toBe(202);
    expect(res.body.state.activeFaults).toEqual(['HTTP_500']);
  });
});

import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { Express } from 'express';
import { CONTROL_HEADERS } from '@phoenix/shared';
import { signControlRequest } from '../src/hmac';

export const TEST_KEY = 'test-key-not-real-0123456789';

export function signedHeaders(
  method: string,
  path: string,
  body = '',
  opts: { key?: string; timestamp?: number; nonce?: string } = {},
): Record<string, string> {
  const timestamp = String(opts.timestamp ?? Date.now());
  const nonce = opts.nonce ?? randomUUID().replace(/-/g, '');
  const signature = signControlRequest(opts.key ?? TEST_KEY, { timestamp, nonce, method, path, body });
  return {
    [CONTROL_HEADERS.timestamp]: timestamp,
    [CONTROL_HEADERS.nonce]: nonce,
    [CONTROL_HEADERS.signature]: signature,
  };
}

export async function signedPost(app: Express, path: string, payload?: unknown) {
  const body = payload === undefined ? '' : JSON.stringify(payload);
  const req = request(app).post(path).set(signedHeaders('POST', path, body));
  if (body) return req.set('Content-Type', 'application/json').send(body);
  return req;
}

export async function signedGet(app: Express, path: string) {
  return request(app).get(path).set(signedHeaders('GET', path));
}

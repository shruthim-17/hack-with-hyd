/**
 * HMAC-SHA256 signing for the demo-app control channel (spec §4.3).
 * Canonical string (see CONTROL_HEADERS in @phoenix/shared):
 *   `${timestamp}.${nonce}.${METHOD}.${path}.${sha256hex(body)}`
 * Headers: x-phoenix-timestamp (ms since epoch), x-phoenix-nonce, x-phoenix-signature (hex).
 * Verification enforces a 30s replay window and a nonce cache.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { CONTROL_HEADERS, DEFAULTS } from '@phoenix/shared';

export const sha256Hex = (data: string | Buffer): string =>
  createHash('sha256').update(data).digest('hex');

export function canonicalControlString(
  timestamp: string,
  nonce: string,
  method: string,
  path: string,
  body: string | Buffer,
): string {
  return `${timestamp}.${nonce}.${method.toUpperCase()}.${path}.${sha256Hex(body)}`;
}

export interface SignInput {
  key: string;
  method: string;
  path: string;
  body?: string | Buffer;
  now?: number;
  nonce?: string;
}

export function signControlRequest(input: SignInput): Record<string, string> {
  const timestamp = String(input.now ?? Date.now());
  const nonce = input.nonce ?? randomBytes(16).toString('hex');
  const signature = createHmac('sha256', input.key)
    .update(canonicalControlString(timestamp, nonce, input.method, input.path, input.body ?? ''))
    .digest('hex');
  return {
    [CONTROL_HEADERS.timestamp]: timestamp,
    [CONTROL_HEADERS.nonce]: nonce,
    [CONTROL_HEADERS.signature]: signature,
  };
}

/** Remembers nonces for the replay window. */
export class NonceCache {
  private readonly seen = new Map<string, number>();
  constructor(private readonly ttlMs: number = DEFAULTS.hmacReplayWindowMs * 2) {}

  /** Returns false if the nonce was already used (replay). */
  remember(nonce: string, now = Date.now()): boolean {
    this.sweep(now);
    if (this.seen.has(nonce)) return false;
    this.seen.set(nonce, now + this.ttlMs);
    return true;
  }

  private sweep(now: number): void {
    for (const [n, exp] of this.seen) if (exp <= now) this.seen.delete(n);
  }

  get size(): number {
    return this.seen.size;
  }
}

export interface VerifyInput {
  key: string;
  method: string;
  path: string;
  body?: string | Buffer;
  headers: Record<string, string | string[] | undefined>;
  nonceCache: NonceCache;
  now?: number;
  windowMs?: number;
}

export type VerifyResult = { ok: true } | { ok: false; reason: string };

const header = (h: VerifyInput['headers'], name: string): string | undefined => {
  const v = h[name] ?? h[name.toLowerCase()];
  return Array.isArray(v) ? v[0] : v;
};

export function verifyControlRequest(input: VerifyInput): VerifyResult {
  const now = input.now ?? Date.now();
  const windowMs = input.windowMs ?? DEFAULTS.hmacReplayWindowMs;
  const ts = header(input.headers, CONTROL_HEADERS.timestamp);
  const nonce = header(input.headers, CONTROL_HEADERS.nonce);
  const sig = header(input.headers, CONTROL_HEADERS.signature);
  if (!ts || !nonce || !sig) return { ok: false, reason: 'missing_headers' };
  if (!/^\d{10,16}$/.test(ts) || !/^[A-Za-z0-9_-]{8,128}$/.test(nonce) || !/^[a-f0-9]{64}$/.test(sig)) {
    return { ok: false, reason: 'malformed_headers' };
  }
  if (Math.abs(now - Number(ts)) > windowMs) return { ok: false, reason: 'stale_timestamp' };

  const expected = createHmac('sha256', input.key)
    .update(canonicalControlString(ts, nonce, input.method, input.path, input.body ?? ''))
    .digest();
  const given = Buffer.from(sig, 'hex');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return { ok: false, reason: 'bad_signature' };
  }
  if (!input.nonceCache.remember(nonce, now)) return { ok: false, reason: 'replayed_nonce' };
  return { ok: true };
}

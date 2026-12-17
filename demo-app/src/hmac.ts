import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { CONTROL_HEADERS, DEFAULTS } from '@phoenix/shared';

/**
 * HMAC-SHA256 verification for the ShopNest control API (spec §4.3).
 * Canonical string: `${timestamp}.${nonce}.${METHOD}.${path}.${sha256(body)}` (hex digests).
 * `timestamp` is epoch milliseconds (epoch seconds are also accepted).
 */

export const sha256Hex = (data: string | Buffer): string =>
  createHash('sha256').update(data).digest('hex');

export function canonicalString(
  timestamp: string,
  nonce: string,
  method: string,
  path: string,
  body: string | Buffer,
): string {
  return `${timestamp}.${nonce}.${method.toUpperCase()}.${path}.${sha256Hex(body)}`;
}

export function signControlRequest(
  key: string,
  input: { timestamp: string; nonce: string; method: string; path: string; body: string | Buffer },
): string {
  return createHmac('sha256', key)
    .update(canonicalString(input.timestamp, input.nonce, input.method, input.path, input.body))
    .digest('hex');
}

export type VerifyFailure =
  | 'CONTROL_DISABLED'
  | 'MISSING_HEADERS'
  | 'BAD_TIMESTAMP'
  | 'STALE_TIMESTAMP'
  | 'BAD_NONCE'
  | 'REPLAYED_NONCE'
  | 'BAD_SIGNATURE';

export interface VerifyInput {
  method: string;
  /** Request path as sent, with query string (e.g. `/control/logs?since=…`). */
  originalUrl: string;
  rawBody: Buffer | string;
  headers: Record<string, string | string[] | undefined>;
}

const NONCE_RE = /^[A-Za-z0-9_-]{8,128}$/;
const MAX_NONCES = 20_000;

const header = (h: VerifyInput['headers'], name: string): string | undefined => {
  const v = h[name];
  return Array.isArray(v) ? v[0] : v;
};

export class ControlVerifier {
  private readonly nonces = new Map<string, number>();

  constructor(
    private readonly key: string | undefined,
    private readonly now: () => number = Date.now,
    private readonly windowMs: number = DEFAULTS.hmacReplayWindowMs,
  ) {}

  get enabled(): boolean {
    return typeof this.key === 'string' && this.key.length >= 16;
  }

  verify(input: VerifyInput): { ok: true } | { ok: false; reason: VerifyFailure } {
    if (!this.enabled || !this.key) return { ok: false, reason: 'CONTROL_DISABLED' };
    const ts = header(input.headers, CONTROL_HEADERS.timestamp);
    const nonce = header(input.headers, CONTROL_HEADERS.nonce);
    const sigRaw = header(input.headers, CONTROL_HEADERS.signature);
    if (!ts || !nonce || !sigRaw) return { ok: false, reason: 'MISSING_HEADERS' };
    if (!/^\d{10,13}$/.test(ts)) return { ok: false, reason: 'BAD_TIMESTAMP' };
    const tsNum = Number(ts);
    const tsMs = ts.length <= 10 ? tsNum * 1000 : tsNum;
    const now = this.now();
    if (Math.abs(now - tsMs) > this.windowMs) return { ok: false, reason: 'STALE_TIMESTAMP' };
    if (!NONCE_RE.test(nonce)) return { ok: false, reason: 'BAD_NONCE' };

    const provided = sigRaw.startsWith('sha256=') ? sigRaw.slice(7) : sigRaw;
    if (!/^[a-f0-9]{64}$/i.test(provided)) return { ok: false, reason: 'BAD_SIGNATURE' };
    const providedBuf = Buffer.from(provided.toLowerCase(), 'hex');

    // The signed path is the request path including its query string; a signer that signs the
    // bare pathname is accepted too (query params on control GETs are read-only filters).
    const pathname = input.originalUrl.split('?')[0] ?? input.originalUrl;
    const candidates = pathname === input.originalUrl ? [pathname] : [input.originalUrl, pathname];
    let match = false;
    for (const path of candidates) {
      const expected = Buffer.from(
        signControlRequest(this.key, {
          timestamp: ts,
          nonce,
          method: input.method,
          path,
          body: input.rawBody,
        }),
        'hex',
      );
      // Constant-time compare (both buffers are 32 bytes).
      if (timingSafeEqual(expected, providedBuf)) match = true;
    }
    if (!match) return { ok: false, reason: 'BAD_SIGNATURE' };

    this.prune(now);
    if (this.nonces.has(nonce)) return { ok: false, reason: 'REPLAYED_NONCE' };
    this.nonces.set(nonce, now + this.windowMs * 2);
    return { ok: true };
  }

  private prune(now: number): void {
    for (const [n, exp] of this.nonces) {
      if (exp <= now) this.nonces.delete(n);
    }
    // Hard cap: drop oldest entries (Map keeps insertion order).
    while (this.nonces.size >= MAX_NONCES) {
      const first = this.nonces.keys().next().value;
      if (first === undefined) break;
      this.nonces.delete(first);
    }
  }
}

/**
 * SSRF guard (spec §20). Every outbound request to a user-supplied URL (monitored apps,
 * webhooks) goes through `safeFetch`:
 * - http/https only, no credentials in the URL;
 * - DNS-resolves the host and blocks private, loopback, link-local, CGNAT, multicast,
 *   reserved and cloud-metadata addresses, unless the host is in MONITOR_ALLOWED_HOSTS;
 * - cloud metadata addresses/hostnames are blocked even when allow-listed;
 * - at most 2 redirects, each re-checked; 5s timeout; 1 MB response cap.
 *
 * Residual risk (documented in docs/SECURITY.md): DNS rebinding between check and connect.
 */
import { BlockList, isIP } from 'node:net';
import { lookup as dnsLookup } from 'node:dns/promises';

export class SsrfError extends Error {
  constructor(
    message: string,
    readonly reason: string,
  ) {
    super(message);
    this.name = 'SsrfError';
  }
}

export type LookupFn = (hostname: string) => Promise<{ address: string; family: number }[]>;

const defaultLookup: LookupFn = (hostname) => dnsLookup(hostname, { all: true, verbatim: true });

const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(net, prefix, 'ipv4');
}
for (const [net, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
  ['64:ff9b::', 96],
  ['2001:db8::', 32],
  ['100::', 64],
] as const) {
  blocked.addSubnet(net, prefix, 'ipv6');
}

const METADATA_IPS = new Set(['169.254.169.254', '169.254.170.2', 'fd00:ec2::254', '100.100.100.200']);
const METADATA_HOSTS = new Set([
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
  'instance-data.ec2.internal',
  'metadata.azure.com',
]);

/** Extracts the IPv4 address embedded in an IPv4-mapped IPv6 address (::ffff:a.b.c.d). */
function mappedV4(ip: string): string | null {
  const lower = ip.toLowerCase();
  const m = /^(?:0{0,4}:){0,5}:?ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  if (m?.[1]) return m[1];
  const hex = /^(?:0{0,4}:){0,5}:?ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (hex?.[1] && hex[2]) {
    const a = parseInt(hex[1], 16);
    const b = parseInt(hex[2], 16);
    return `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`;
  }
  return null;
}

export function isMetadataAddress(ip: string): boolean {
  const v4 = mappedV4(ip) ?? ip;
  return METADATA_IPS.has(v4.toLowerCase());
}

/** True when the address must not be contacted (private, loopback, link-local, reserved…). */
export function isBlockedAddress(ip: string): boolean {
  const v4 = mappedV4(ip);
  if (v4) return blocked.check(v4, 'ipv4');
  const family = isIP(ip);
  if (family === 4) return blocked.check(ip, 'ipv4');
  if (family === 6) return blocked.check(ip, 'ipv6');
  return true;
}

function normaliseHost(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '');
}

function isAllowListed(url: URL, allowedHosts: readonly string[]): boolean {
  const host = normaliseHost(url.hostname);
  const hostPort = url.port ? `${host}:${url.port}` : host;
  return allowedHosts.some((h) => {
    const a = h.trim().toLowerCase();
    return a === host || a === hostPort;
  });
}

export interface SsrfOptions {
  allowedHosts?: readonly string[];
  lookup?: LookupFn;
}

/** Validates a URL for outbound use. Throws SsrfError if it is not allowed. */
export async function assertSafeUrl(raw: string | URL, opts: SsrfOptions = {}): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SsrfError('Invalid URL', 'invalid_url');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new SsrfError('Only http and https URLs are allowed', 'protocol');
  }
  if (url.username || url.password) {
    throw new SsrfError('Credentials in URLs are not allowed', 'credentials');
  }
  const host = normaliseHost(url.hostname);
  if (METADATA_HOSTS.has(host)) throw new SsrfError('Metadata host blocked', 'metadata');

  const allowListed = isAllowListed(url, opts.allowedHosts ?? []);
  let addresses: string[];
  if (isIP(host)) {
    addresses = [host];
  } else {
    try {
      addresses = (await (opts.lookup ?? defaultLookup)(host)).map((a) => a.address);
    } catch {
      throw new SsrfError('Host could not be resolved', 'dns');
    }
    if (addresses.length === 0) throw new SsrfError('Host could not be resolved', 'dns');
  }
  for (const ip of addresses) {
    if (isMetadataAddress(ip)) throw new SsrfError('Metadata address blocked', 'metadata');
    if (!allowListed && isBlockedAddress(ip)) {
      throw new SsrfError('Destination address is not allowed', 'private_address');
    }
  }
  return url;
}

export interface SafeFetchOptions extends SsrfOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  signal?: AbortSignal;
}

export interface SafeFetchResponse {
  status: number;
  ok: boolean;
  url: string;
  headers: Headers;
  body: Buffer;
  redirects: number;
  elapsedMs: number;
  text(): string;
  json<T = unknown>(): T;
}

export const SAFE_FETCH_DEFAULTS = { timeoutMs: 5_000, maxBytes: 1_048_576, maxRedirects: 2 };

async function readCapped(res: Response, maxBytes: number): Promise<Buffer> {
  const declared = Number(res.headers.get('content-length') ?? '0');
  if (declared > maxBytes) throw new SsrfError('Response too large', 'too_large');
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new SsrfError('Response too large', 'too_large');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

/** fetch() with the SSRF guard, redirect re-checks, timeout and size cap. */
export async function safeFetch(raw: string, opts: SafeFetchOptions = {}): Promise<SafeFetchResponse> {
  const timeoutMs = opts.timeoutMs ?? SAFE_FETCH_DEFAULTS.timeoutMs;
  const maxBytes = opts.maxBytes ?? SAFE_FETCH_DEFAULTS.maxBytes;
  const maxRedirects = opts.maxRedirects ?? SAFE_FETCH_DEFAULTS.maxRedirects;
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = opts.signal ? AbortSignal.any([timeout, opts.signal]) : timeout;
  const started = Date.now();

  let current = raw;
  let method = (opts.method ?? 'GET').toUpperCase();
  let body = opts.body;
  for (let redirects = 0; ; redirects++) {
    const url = await assertSafeUrl(current, opts);
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers: opts.headers,
        body: method === 'GET' || method === 'HEAD' ? undefined : body,
        redirect: 'manual',
        signal,
      });
    } catch (e) {
      if (signal.aborted) throw new SsrfError('Request timed out', 'timeout');
      throw new SsrfError(`Request failed: ${(e as Error).message}`, 'network');
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      await res.body?.cancel().catch(() => undefined);
      if (redirects >= maxRedirects) throw new SsrfError('Too many redirects', 'redirects');
      current = new URL(res.headers.get('location') as string, url).toString();
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
        method = 'GET';
        body = undefined;
      }
      continue;
    }
    let buf: Buffer;
    try {
      buf = await readCapped(res, maxBytes);
    } catch (e) {
      if (e instanceof SsrfError) throw e;
      if (signal.aborted) throw new SsrfError('Request timed out', 'timeout');
      throw new SsrfError('Failed to read response', 'network');
    }
    return {
      status: res.status,
      ok: res.ok,
      url: url.toString(),
      headers: res.headers,
      body: buf,
      redirects,
      elapsedMs: Date.now() - started,
      text: () => buf.toString('utf8'),
      json: <T>() => JSON.parse(buf.toString('utf8')) as T,
    };
  }
}

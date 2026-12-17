/**
 * Secret / PII scrubber (spec §4.4). Applied to ingested logs before storage, every AI prompt
 * and every error response. Matches are replaced with `[REDACTED:<type>]`.
 */

export interface RedactResult {
  text: string;
  count: number;
  types: string[];
}

interface Rule {
  type: string;
  re: RegExp;
  /** Custom replacement; default replaces the whole match. */
  replace?: (match: string, ...groups: string[]) => string;
}

const tag = (type: string): string => `[REDACTED:${type}]`;
const NOT_REDACTED = '(?!\\[REDACTED)';

const RULES: Rule[] = [
  {
    type: 'pem',
    re: /-----BEGIN [A-Z0-9 ]+-----[\s\S]*?-----END [A-Z0-9 ]+-----/g,
  },
  { type: 'jwt', re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{8,}/g },
  {
    type: 'credentials',
    re: /\b([a-z][a-z0-9+.-]{1,20}):\/\/([^\s:/@]+):([^\s@/]+)@/gi,
    replace: (_m, scheme) => `${scheme}://${tag('credentials')}@`,
  },
  {
    type: 'bearer',
    re: /\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{8,}/gi,
    replace: (_m, kind) => `${kind} ${tag('bearer')}`,
  },
  { type: 'aws_key', re: /\b(?:AKIA|ASIA|AGPA|AIDA|AROA)[0-9A-Z]{16}\b/g },
  {
    type: 'aws_secret',
    re: /\b(aws_secret_access_key|aws_session_token)\s*[=:]\s*["']?[A-Za-z0-9/+=]{20,}["']?/gi,
    replace: (_m, k) => `${k}=${tag('aws_secret')}`,
  },
  { type: 'google_api_key', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { type: 'gcp_oauth', re: /\bya29\.[0-9A-Za-z_-]{20,}/g },
  { type: 'groq_key', re: /\bgsk_[A-Za-z0-9]{20,}\b/g },
  { type: 'openai_key', re: /\bsk-(?:proj-|svcacct-|admin-|ant-)?[A-Za-z0-9_-]{20,}/g },
  { type: 'github_token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{22,})\b/g },
  { type: 'stripe_key', re: /\b(?:sk|rk|pk|whsec)_(?:live|test)_[A-Za-z0-9]{16,}\b/g },
  { type: 'slack_token', re: /\bxox[abposr]-[A-Za-z0-9-]{10,}/g },
  {
    type: 'secret',
    re: new RegExp(
      `\\b(api[_-]?key|apikey|secret|client[_-]?secret|password|passwd|pwd|access[_-]?token|refresh[_-]?token|auth[_-]?token|token)(["']?\\s*[=:]\\s*["']?)${NOT_REDACTED}([^\\s"',;&}]{6,})`,
      'gi',
    ),
    replace: (_m, key, sep) => `${key}${sep}${tag('secret')}`,
  },
  { type: 'email', re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
  {
    type: 'phone',
    re: /(?<![\w.+])(?:\+\d{1,3}[\s.-]?\(?\d{1,4}\)?(?:[\s.-]?\d{2,4}){2,4}|\(\d{3}\)\s?\d{3}-\d{4}|\b\d{3}-\d{3}-\d{4})(?![\w.])/g,
  },
];

/** Shannon entropy in bits per character. */
export function shannonEntropy(s: string): number {
  if (!s) return 0;
  const freq = new Map<string, number>();
  for (const ch of s) freq.set(ch, (freq.get(ch) ?? 0) + 1);
  let h = 0;
  for (const n of freq.values()) {
    const p = n / s.length;
    h -= p * Math.log2(p);
  }
  return h;
}

const HIGH_ENTROPY_CANDIDATE = /(?<![A-Za-z0-9+/=_-])[A-Za-z0-9+/=_-]{32,}(?![A-Za-z0-9+/=_-])/g;

function isHighEntropy(token: string): boolean {
  if (token.startsWith('REDACTED')) return false;
  if (!/[A-Za-z]/.test(token) || !/[0-9]/.test(token)) return false;
  if (/^[a-f0-9-]+$/i.test(token)) return false; // hex digests, trace ids, uuids
  if (/^[a-z_-]+$/i.test(token)) return false;
  return shannonEntropy(token) >= 4.3;
}

export function redact(input: string): RedactResult {
  let text = input;
  let count = 0;
  const types = new Set<string>();
  for (const rule of RULES) {
    rule.re.lastIndex = 0;
    text = text.replace(rule.re, (match: string, ...rest: unknown[]) => {
      count += 1;
      types.add(rule.type);
      const groups = rest.filter((g): g is string => typeof g === 'string');
      return rule.replace ? rule.replace(match, ...groups) : tag(rule.type);
    });
  }
  text = text.replace(HIGH_ENTROPY_CANDIDATE, (match) => {
    if (!isHighEntropy(match)) return match;
    count += 1;
    types.add('high_entropy');
    return tag('high_entropy');
  });
  return { text, count, types: [...types] };
}

/** Convenience: redacted text only. */
export const redactText = (input: string): string => redact(input).text;

/** Deeply redacts every string inside a JSON-like value. Keys named like secrets are masked whole. */
export function redactValue<T>(value: T, counter: { count: number } = { count: 0 }): T {
  const SECRET_KEY = /^(password|passwd|secret|token|api[_-]?key|authorization|cookie|private[_-]?key)$/i;
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') {
      const r = redact(v);
      counter.count += r.count;
      return r.text;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      const out: Record<string, unknown> = {};
      for (const [k, inner] of Object.entries(v as Record<string, unknown>)) {
        if (SECRET_KEY.test(k) && inner !== null && inner !== undefined && inner !== '') {
          counter.count += 1;
          out[k] = tag('secret');
        } else {
          out[k] = walk(inner);
        }
      }
      return out;
    }
    return v;
  };
  return walk(value) as T;
}

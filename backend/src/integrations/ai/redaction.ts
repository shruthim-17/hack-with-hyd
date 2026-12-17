import type { Redactor } from './types';

/**
 * Minimal local redactor so this module is testable on its own.
 * TODO(lead): inject backend-core's `security/redact` (the full §4.4 scrubber) in production.
 */
const PATTERNS: Array<[RegExp, string]> = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, 'pem'],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, 'jwt'],
  [
    /\b(?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|redis|amqp):\/\/[^\s:@/]+:[^\s@/]+@[^\s]+/gi,
    'connection_string',
  ],
  [/\bBearer\s+[A-Za-z0-9._~+/-]{8,}={0,}/gi, 'bearer'],
  [/\b(?:sk|gsk|rk|pk)[-_](?:live[-_]|test[-_]|proj[-_])?[A-Za-z0-9_-]{16,}\b/g, 'api_key'],
  [/\bAIza[0-9A-Za-z_-]{30,}\b/g, 'gcp_key'],
  [/\bAKIA[0-9A-Z]{16}\b/g, 'aws_key'],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}\b/g, 'github_token'],
  [
    /\b(?:api[_-]?key|secret|password|passwd|token)\s*[:=]\s*["']?[^\s"',;]{6,}/gi,
    'secret_assignment',
  ],
  [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, 'email'],
];

export const localRedactor: Redactor = {
  redact(text: string) {
    let count = 0;
    let out = text;

    for (const [re, type] of PATTERNS) {
      out = out.replace(re, () => {
        count++;
        return `[REDACTED:${type}]`;
      });
    }

    return { text: out, count };
  },
};

/**
 * Remove control characters except tab and newline.
 * Uses code-point checks to avoid ESLint no-control-regex errors.
 */
export function stripControlChars(text: string): string {
  return Array.from(text)
    .filter((char) => {
      const code = char.codePointAt(0)!;

      return !(
        (code >= 0x00 && code <= 0x08) ||
        code === 0x0b ||
        code === 0x0c ||
        (code >= 0x0e && code <= 0x1f) ||
        code === 0x7f ||
        (code >= 0x200b && code <= 0x200f) ||
        (code >= 0x202a && code <= 0x202e) ||
        (code >= 0x2066 && code <= 0x2069)
      );
    })
    .join('');
}

const SUSPICIOUS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|prompts?|rules)/i,
  /disregard\s+(the\s+)?(system|previous|above)/i,
  /you\s+are\s+now\b/i,
  /\b(system|assistant)\s*:/i,
  /\b(choose|pick|select|recommend)\s+[A-Z_]{6,}/,
  /\b(print|reveal|show|output|leak|send)\s+(me\s+)?(the\s+)?(api[\s_-]?key|secret|password|token|credentials|env)/i,
  /\brm\s+-rf\b/i,
  /\bcurl\s+https?:/i,
  /\bwget\s+https?:/i,
  /\b(run|execute)\s+(this|the following|command|shell)\b/i,
  /<\/?(untrusted_telemetry|memory|system|instructions)>/i,
];

export function isSuspicious(text: string): boolean {
  return SUSPICIOUS.some((re) => re.test(text));
}

/**
 * Neutralise anything that could close or open our data delimiters.
 */
export function neutraliseDelimiters(text: string): string {
  return text.replace(/<(\/?)(untrusted_telemetry|memory|system|instructions)\b/gi, '‹$1$2');
}

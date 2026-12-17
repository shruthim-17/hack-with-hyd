import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { pino, type DestinationStream, type Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import { INGEST_TOKEN_HEADER } from '@phoenix/shared';
import { redactValue, redactText } from '../security/redact';

export type { Logger };

/** pino redaction paths (spec §4.4). */
export const LOG_REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  `req.headers["${INGEST_TOKEN_HEADER}"]`,
  'req.headers["x-phoenix-signature"]',
  'res.headers["set-cookie"]',
  'headers.authorization',
  'headers.cookie',
  '*.password',
  '*.passwordHash',
  '*.apiKey',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.secret',
  '*.authorization',
  '*.authHeader',
  '*.value',
  '*.wrappedDek',
  '*.ct',
];

export interface LoggerOptions {
  level?: string;
  pretty?: boolean;
  destination?: DestinationStream;
}

/**
 * Structured logger. Besides path redaction, every string argument and object passed to a log
 * call is run through the `redact()` scrubber, so planted secrets never reach log output.
 */
export function createLogger(opts: LoggerOptions = {}): Logger {
  const options = {
    level: opts.level ?? 'info',
    base: { service: 'phoenix-backend' },
    redact: { paths: LOG_REDACT_PATHS, censor: '[REDACTED]' },
    hooks: {
      logMethod(this: Logger, args: unknown[], method: (...a: unknown[]) => void) {
        const cleaned = args.map((a) => {
          if (typeof a === 'string') return redactText(a);
          if (a instanceof Error) return { err: { type: a.name, message: redactText(a.message) } };
          if (a && typeof a === 'object' && !isHttpObject(a)) return redactValue(a);
          return a;
        });
        method.apply(this, cleaned);
      },
    },
  };
  if (opts.destination) return pino(options, opts.destination);
  if (opts.pretty) {
    return pino({ ...options, transport: { target: 'pino-pretty', options: { colorize: true } } });
  }
  return pino(options);
}

function isHttpObject(a: object): boolean {
  return 'req' in a || 'res' in a;
}

/** pino-http middleware. Uses the requestId set earlier; never logs bodies. */
export function createHttpLogger(logger: Logger) {
  return pinoHttp({
    logger,
    genReqId: (req: IncomingMessage) =>
      (req as IncomingMessage & { requestId?: string }).requestId ?? randomUUID(),
    customLogLevel: (_req: IncomingMessage, res: ServerResponse, err?: Error) =>
      err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
    autoLogging: { ignore: (req: IncomingMessage) => req.url === '/api/health' },
    serializers: {
      req: (req: { id: unknown; method: string; url: string }) => ({
        id: req.id,
        method: req.method,
        url: redactText(req.url ?? ''),
      }),
      res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
    },
  });
}

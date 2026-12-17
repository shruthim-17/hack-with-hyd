import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import type { Logger } from 'pino';
import { controlFaultSchema, type DemoState } from '@phoenix/shared';
import { Catalog } from './catalog';
import {
  ConfigValidationError,
  DbTimeoutError,
  FaultController,
  sleep,
  type FaultOptions,
  type FixAction,
} from './faults';
import { ControlVerifier } from './hmac';
import { LogBuffer, createLogger } from './logger';
import { createMetrics, type AppMetrics } from './metrics';

export interface DemoAppOptions {
  controlKey: string | undefined;
  faults?: Partial<FaultOptions>;
  /** Write JSON logs to stdout (off in tests). */
  stdoutLogs?: boolean;
  now?: () => number;
}

export interface DemoApp {
  app: Express;
  faults: FaultController;
  logs: LogBuffer;
  log: Logger;
  metrics: AppMetrics;
  verifier: ControlVerifier;
  close(): void;
}

const SERVICE = 'shopnest';

type RawRequest = Request & { rawBody?: Buffer };

export function createDemoApp(opts: DemoAppOptions): DemoApp {
  const now = opts.now ?? Date.now;
  const logs = new LogBuffer(2000);
  const log = createLogger({ service: SERVICE, buffer: logs, stdout: opts.stdoutLogs ?? false });
  const faults = new FaultController(log, { ...opts.faults, now });
  const catalog = new Catalog(now());
  const metrics = createMetrics(faults);
  const verifier = new ControlVerifier(opts.controlKey, now);

  const app = express();
  app.disable('x-powered-by');
  app.use(
    express.json({
      limit: '16kb',
      verify: (req, _res, buf) => {
        (req as RawRequest).rawBody = Buffer.from(buf);
      },
    }),
  );

  // Request metrics + access log (business routes only).
  app.use((req, res, next) => {
    const start = performance.now();
    res.on('finish', () => {
      const route = routeLabel(req.path);
      const status = String(res.statusCode);
      const seconds = (performance.now() - start) / 1000;
      metrics.httpRequests.inc({ method: req.method, route, status });
      metrics.httpDuration.observe({ method: req.method, route, status }, seconds);
      if (route.startsWith('/control') || route === '/metrics') return;
      const ms = Math.round(seconds * 1000);
      if (res.statusCode >= 500) {
        log.error({ method: req.method, path: req.path, status: res.statusCode, durationMs: ms }, `${req.method} ${req.path} ${res.statusCode} ${ms}ms`);
      } else if (ms > 2000) {
        log.warn({ method: req.method, path: req.path, status: res.statusCode, durationMs: ms }, `slow request ${req.method} ${req.path} took ${ms}ms (p99 budget 800ms)`);
      }
    });
    next();
  });

  // ------------------------------------------------------------------ control API (signed)
  const control = express.Router();
  control.use((req: RawRequest, res, next) => {
    const result = verifier.verify({
      method: req.method,
      originalUrl: req.originalUrl,
      rawBody: req.rawBody ?? Buffer.alloc(0),
      headers: req.headers,
    });
    if (!result.ok) {
      log.warn({ reason: result.reason, path: req.path, ip: req.ip }, 'control request rejected');
      const status = result.reason === 'CONTROL_DISABLED' ? 503 : 401;
      res.status(status).json({ error: 'unauthorized', reason: result.reason });
      return;
    }
    next();
  });

  control.get('/state', (_req, res) => {
    const body: DemoState = faults.state();
    res.json(body);
  });
  control.get('/deployments', (_req, res) => {
    res.json({ service: SERVICE, current: faults.version, deployments: faults.deployments });
  });
  control.get('/logs', (req, res) => {
    const since = typeof req.query.since === 'string' ? req.query.since : undefined;
    const limitRaw = Number(req.query.limit ?? 500);
    const limit = Number.isFinite(limitRaw) ? Math.min(1000, Math.max(1, Math.floor(limitRaw))) : 500;
    res.json({ service: SERVICE, logs: logs.since(since, limit) });
  });
  control.post('/fault', (req, res) => {
    const parsed = controlFaultSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'validation_error', issues: parsed.error.issues });
      return;
    }
    faults.inject(parsed.data);
    res.status(202).json({ ok: true, state: faults.state() });
  });
  const fix = (action: FixAction) => (_req: Request, res: Response) => {
    const result = faults.applyFix(action);
    res.json({ ok: true, ...result, state: faults.state() });
  };
  control.post('/restart', fix('restart'));
  control.post('/rollback', fix('rollback'));
  control.post('/config/restore', fix('config_restore'));
  control.post('/worker/restart', fix('worker_restart'));
  control.post('/reset', (_req, res) => {
    faults.reset();
    logs.clear();
    res.json({ ok: true, state: faults.state() });
  });
  app.use('/control', control);

  // ------------------------------------------------------------------ metrics
  app.get('/metrics', async (_req, res) => {
    res.set('Content-Type', metrics.registry.contentType);
    res.send(await metrics.registry.metrics());
  });

  // ------------------------------------------------------------------ fault gate for public routes
  app.use(async (req, res, next) => {
    if (faults.isActive('SERVER_UNAVAILABLE')) {
      res.set('Connection', 'close');
      res.status(503).json({ error: 'service_unavailable', message: 'upstream connect error: connection refused' });
      return;
    }
    const delay = faults.slowLatencyMs();
    if (delay > 0) await sleep(delay);
    next();
  });

  app.get('/health', async (_req, res) => {
    const usage = faults.resourceUsage();
    let database: 'up' | 'timeout' = 'up';
    try {
      await faults.dbQuery('SELECT 1', () => 1, faults.opts.healthDbTimeoutMs);
    } catch (err) {
      if (err instanceof DbTimeoutError) {
        database = 'timeout';
        metrics.dbTimeouts.inc();
      } else throw err;
    }
    const checks = {
      database,
      config: faults.configValid ? 'valid' : 'invalid',
      worker: faults.workerHealthy ? 'running' : 'stalled',
    };
    const pressure = faults.cpuPressure(85) || usage.memoryUsage > 90;
    const status =
      database !== 'up' ? 'down' : !faults.configValid || !faults.workerHealthy || pressure ? 'degraded' : 'ok';
    res.status(status === 'down' ? 503 : 200).json({
      status,
      service: SERVICE,
      version: faults.version,
      configVersion: faults.configVersion,
      uptimeSeconds: Math.round((now() - faults.startedAt) / 1000),
      checks,
      cpuUsage: usage.cpuUsage,
      memoryUsage: usage.memoryUsage,
      time: new Date(now()).toISOString(),
    });
  });

  const fail500 = (req: Request, res: Response): boolean => {
    if (!faults.shouldFail500()) return false;
    log.error(
      { err: { type: 'TypeError', stack: 'TypeError: Cannot read properties of undefined (reading \'priceCents\')\n    at CartService.price (cart-service.ts:88:31)' }, path: req.path },
      "Unhandled TypeError: Cannot read properties of undefined (reading 'priceCents')",
    );
    res.status(500).json({ error: 'internal_error' });
    return true;
  };

  app.get('/api/products', async (req, res) => {
    if (fail500(req, res)) return;
    const products = await faults.dbQuery('SELECT sku, name, price_cents, stock FROM products', () => catalog.products);
    res.json({ items: products, total: products.length });
  });

  app.get('/api/orders', async (req, res) => {
    if (fail500(req, res)) return;
    const orders = await faults.dbQuery(
      'SELECT * FROM orders ORDER BY created_at DESC LIMIT 50',
      () => [...catalog.orders].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    );
    res.json({ items: orders, total: orders.length });
  });

  app.get('/api/checkout', async (req, res) => {
    if (fail500(req, res)) return;
    try {
      const cart = catalog.sampleCart();
      await faults.dbQuery('SELECT sku, stock FROM inventory WHERE sku = ANY($1) FOR UPDATE', () => cart);
      if (!faults.configValid) {
        throw new ConfigValidationError(
          'ConfigValidationError: payments.gatewayUrl must be a valid URL (got "htps//payments-gw.internal")',
        );
      }
      const totalCents = cart.reduce((s, l) => s + l.qty * l.unitPriceCents, 0);
      res.json({
        checkoutId: `chk_${now().toString(36)}`,
        lines: cart,
        totalCents,
        currency: 'USD',
        paymentGateway: 'payments-gw.internal',
        status: 'READY',
      });
    } catch (err) {
      if (err instanceof DbTimeoutError) {
        metrics.dbTimeouts.inc();
        log.error({ err: { type: err.name, code: err.code }, orderFlow: 'checkout' }, `checkout failed: ${err.message}`);
        res.status(500).json({ error: 'checkout_failed', code: err.code });
        return;
      }
      if (err instanceof ConfigValidationError) {
        log.error({ err: { type: err.name }, configVersion: faults.configVersion }, err.message);
        res.status(500).json({ error: 'checkout_failed', code: 'CONFIG_INVALID' });
        return;
      }
      throw err;
    }
  });

  // DB timeouts on catalogue routes surface as 500s via the error handler.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof DbTimeoutError) {
      metrics.dbTimeouts.inc();
      res.status(500).json({ error: 'database_timeout', code: err.code });
      return;
    }
    log.error({ err: { type: err instanceof Error ? err.name : 'unknown' } }, err instanceof Error ? err.message : 'unhandled error');
    res.status(500).json({ error: 'internal_error' });
  });

  return {
    app,
    faults,
    logs,
    log,
    metrics,
    verifier,
    close: () => faults.dispose(),
  };
}

function routeLabel(path: string): string {
  if (path.startsWith('/control')) return '/control';
  if (['/health', '/metrics', '/api/products', '/api/orders', '/api/checkout'].includes(path)) return path;
  return 'other';
}

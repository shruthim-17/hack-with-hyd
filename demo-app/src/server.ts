import { loadShopNestEnv } from './loadEnv';

await loadShopNestEnv();
import { initTracing } from './tracing';

/** ShopNest entrypoint. Tracing (optional) starts before the app modules load. */
const tracing = await initTracing('v2.3.0');
const { createDemoApp } = await import('./app');

const memoryLimitMb = Number(process.env.MEMORY_LIMIT_MB ?? 512);
const demo = createDemoApp({
  controlKey: process.env.DEMO_APP_CONTROL_KEY,
  stdoutLogs: true,
  faults: Number.isFinite(memoryLimitMb) && memoryLimitMb > 0 ? { memoryLimitMb } : {},
});

if (!demo.verifier.enabled) {
  demo.log.warn('DEMO_APP_CONTROL_KEY missing or shorter than 16 chars; control API disabled');
}

const port = Number(process.env.PORT ?? 4100);
const server = demo.app.listen(port, () => {
  demo.log.info(
    { port, version: demo.faults.version },
    `ShopNest ${demo.faults.version} listening on :${port}`,
  );
});

const shutdown = (signal: string): void => {
  demo.log.info({ signal }, 'shutting down');
  demo.close();
  server.close(() => {
    void (tracing?.shutdown() ?? Promise.resolve()).finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(0), 5000).unref();
};
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

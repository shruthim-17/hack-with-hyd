import './config/loadEnv';
import http from 'node:http';
import mongoose from 'mongoose';
import { parseEnv } from './config/env';
import { createApp } from './app';
import { createLogger } from './middleware/logger';
import { createRuntime } from './orchestrator/runtime';
import { SecretVault, setVault } from './security/secretVault';
import { createSocketServer } from './sockets';

async function main(): Promise<void> {
  const env = parseEnv();
  const logger = createLogger({ level: env.LOG_LEVEL });
  mongoose.set('strictQuery', true);

  const vault = new SecretVault({
    active: { kid: env.PHOENIX_MASTER_KEY_ID, key: Buffer.from(env.PHOENIX_MASTER_KEY, 'base64') },
    previous:
      env.PHOENIX_PREVIOUS_MASTER_KEY && env.PHOENIX_PREVIOUS_MASTER_KEY_ID
        ? {
            kid: env.PHOENIX_PREVIOUS_MASTER_KEY_ID,
            key: Buffer.from(env.PHOENIX_PREVIOUS_MASTER_KEY, 'base64'),
          }
        : undefined,
  });
  setVault(vault);

  await mongoose.connect(env.MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
  logger.info('mongo connected');

  // Register the HTTP handler before Socket.IO attaches: Socket.IO wraps existing listeners and
  // claims /socket.io/ itself. A second 'request' listener would answer those requests twice.
  let handler: http.RequestListener = (_req, res) => {
    res.statusCode = 503;
    res.end();
  };
  const server = http.createServer((req, res) => handler(req, res));
  const sockets = createSocketServer(server, {
    jwtSecret: env.JWT_SECRET,
    corsOrigin: [env.FRONTEND_URL],
    logger,
  });
  const runtime = createRuntime({ env, logger, vault, broadcaster: sockets.broadcaster });
  const app = createApp({
    env,
    logger,
    isDbUp: () => mongoose.connection.readyState === 1,
    routers: runtime.routers,
  });
  handler = app;

  server.listen(env.PORT, () =>
    logger.info(`backend listening on :${env.PORT} (demo=${env.DEMO_MODE})`),
  );
  await runtime.start();

  const shutdown = (signal: string) => {
    logger.info(`${signal} received, shutting down`);
    const force = setTimeout(() => process.exit(1), 15_000);
    force.unref();
    void (async () => {
      await runtime.stop().catch(() => undefined);
      await sockets.close().catch(() => undefined);
      server.close(() => {
        void mongoose.disconnect().finally(() => process.exit(0));
      });
    })();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err: unknown) => {
  console.error((err as Error).message);
  process.exit(1);
});

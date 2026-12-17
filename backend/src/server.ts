import './config/loadEnv';
import http from 'node:http';
import mongoose from 'mongoose';
import { parseEnv } from './config/env';
import { createApp } from './app';

async function main(): Promise<void> {
  const env = parseEnv();
  mongoose.set('strictQuery', true);
  mongoose.set('sanitizeFilter', true);

  const app = createApp({ env, isDbUp: () => mongoose.connection.readyState === 1 });
  const server = http.createServer(app);

  mongoose
    .connect(env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 })
    .then(() => console.log('[phoenix] mongo connected'))
    .catch((err: unknown) => {
      console.error('[phoenix] mongo connection failed:', (err as Error).message);
    });

  server.listen(env.PORT, () => {
    console.log(`[phoenix] backend listening on :${env.PORT} (demo=${env.DEMO_MODE})`);
  });

  const shutdown = (signal: string) => {
    console.log(`[phoenix] ${signal} received, shutting down`);
    server.close(() => {
      void mongoose.disconnect().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err: unknown) => {
  console.error((err as Error).message);
  process.exit(1);
});

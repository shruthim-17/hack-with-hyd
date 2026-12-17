import '../src/config/loadEnv';
import mongoose from 'mongoose';
import { parseEnv, type Env } from '../src/config/env';
import { SecretVault, setVault } from '../src/security/secretVault';

/** Shared bootstrap for CLI scripts: env, vault, Mongo. */
export async function connect(): Promise<Env> {
  const env = parseEnv();
  setVault(
    new SecretVault({
      active: {
        kid: env.PHOENIX_MASTER_KEY_ID,
        key: Buffer.from(env.PHOENIX_MASTER_KEY, 'base64'),
      },
    }),
  );
  mongoose.set('strictQuery', true);
  await mongoose.connect(env.MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
  return env;
}

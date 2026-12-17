/** One-command demo reset (spec §24): reseed Phoenix and reset ShopNest faults. */
import mongoose from 'mongoose';
import { connect } from './connect';
import { seed } from './seed/seed';
import { createControlTransport } from '../src/orchestrator/demoControl';

const env = await connect();
const started = Date.now();
const transport = createControlTransport({
  baseUrl: env.DEMO_APP_URL,
  key: env.DEMO_APP_CONTROL_KEY,
  allowedHosts: env.MONITOR_ALLOWED_HOSTS,
});
try {
  const res = await transport.request('POST', '/control/reset', {});
  console.log(`ShopNest reset: HTTP ${res.status}`);
} catch (err) {
  console.warn(`ShopNest not reachable (${(err as Error).message}); Phoenix data reset only`);
}
await seed(env);
console.log(`✓ demo reset in ${((Date.now() - started) / 1000).toFixed(1)}s`);
await mongoose.disconnect();

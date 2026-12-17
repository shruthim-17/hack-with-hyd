import mongoose from 'mongoose';
import { connect } from './connect';
import { seed } from './seed/seed';

const env = await connect();
const started = Date.now();
await seed(env);
console.log(`✓ seed complete in ${((Date.now() - started) / 1000).toFixed(1)}s`);
await mongoose.disconnect();

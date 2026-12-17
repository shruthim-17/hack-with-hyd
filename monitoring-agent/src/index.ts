import pino from 'pino';
import { MonitoringAgent } from './agent';
import { loadConfig } from './config';

/** Phoenix monitoring agent: samples host CPU/memory and pushes them to Phoenix. */
export const AGENT_NAME = 'phoenix-monitoring-agent';

const logger = pino({ name: AGENT_NAME });

let config;
try {
  config = loadConfig(process.env);
} catch (err) {
  logger.error({}, err instanceof Error ? err.message : 'invalid config');
  process.exit(1);
}

const agent = new MonitoringAgent({
  config,
  logger,
  fetch: (url, init) => fetch(url, init),
});
logger.info(
  { phoenix: config.PHOENIX_URL, applicationId: config.APPLICATION_ID, service: config.SERVICE_NAME, intervalMs: config.INTERVAL_MS },
  'monitoring agent started',
);
agent.start();

const shutdown = (): void => {
  agent.stop();
  void agent.flush().finally(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

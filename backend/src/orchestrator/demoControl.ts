/**
 * Outbound HTTP to monitored apps and the ShopNest control API.
 * Every call goes through the SSRF guard (`safeFetch`); control calls are HMAC-signed (spec §4.3).
 */
import { demoStateSchema, type DemoState, type FaultScenario } from '@phoenix/shared';
import type {
  ControlResult,
  DemoControlClient,
  DemoControlState,
  HealthProbe,
  HealthSample,
} from '../actions/ports';
import type { HttpProbe } from '../engines/monitoringEngine';
import type { ControlTransport } from '../integrations/monitoring/shopNestCollector';
import { signControlRequest } from '../security/hmac';
import { safeFetch } from '../security/ssrf';

export interface ControlConfig {
  baseUrl: string;
  key: string;
  allowedHosts: readonly string[];
}

/** HMAC-signed transport to ShopNest `/control/*`. The signed path includes the query string. */
export function createControlTransport(cfg: ControlConfig): ControlTransport {
  return {
    async request(method, path, body) {
      const payload = body === undefined ? '' : JSON.stringify(body);
      const headers: Record<string, string> = {
        ...signControlRequest({ key: cfg.key, method, path, body: payload }),
        accept: 'application/json',
      };
      if (payload) headers['content-type'] = 'application/json';
      const res = await safeFetch(new URL(path, cfg.baseUrl).toString(), {
        method,
        headers,
        body: payload || undefined,
        allowedHosts: cfg.allowedHosts,
        timeoutMs: 8_000,
      });
      let parsed: unknown;
      try {
        parsed = res.json();
      } catch {
        parsed = null;
      }
      return { status: res.status, body: parsed };
    },
  };
}

export function toControlState(s: DemoState): DemoControlState {
  return {
    healthy: s.activeFaults.length === 0,
    activeFaults: s.activeFaults,
    currentVersion: s.version,
    previousVersion: s.previousVersion,
    configSnapshotAvailable: true,
    workerHealthy: s.workerHealthy,
  };
}

/**
 * DemoControlClient for the healing executor. Only applications whose base URL is the ShopNest
 * control host are controllable; others get `ok: false` (runbook only).
 */
export function createDemoControlClient(
  transport: ControlTransport,
  isControllable: (applicationId: string) => Promise<boolean>,
): DemoControlClient & {
  injectFault(scenario: FaultScenario, stubborn: boolean, intensity: number): Promise<DemoState>;
  reset(): Promise<DemoState>;
  state(): Promise<DemoState>;
} {
  const call = async (
    applicationId: string,
    path: string,
    body: unknown = {},
  ): Promise<ControlResult> => {
    if (!(await isControllable(applicationId))) {
      return { ok: false, message: 'No control channel for this application (runbook only)' };
    }
    const res = await transport.request('POST', path, body);
    const b = (res.body ?? {}) as { state?: unknown; message?: string; cleared?: unknown };
    const st = demoStateSchema.safeParse(b.state);
    return {
      ok: res.status >= 200 && res.status < 300,
      message: b.message ?? `control ${path} → HTTP ${res.status}`,
      state: st.success ? toControlState(st.data) : undefined,
    };
  };
  const state = async (): Promise<DemoState> => {
    const res = await transport.request('GET', '/control/state');
    return demoStateSchema.parse(res.body);
  };
  return {
    restart: (id) => call(id, '/control/restart'),
    rollback: (id, targetVersion) => call(id, '/control/rollback', { targetVersion }),
    restoreConfig: (id) => call(id, '/control/config/restore'),
    restartWorker: (id) => call(id, '/control/worker/restart'),
    async getState(id) {
      if (!(await isControllable(id))) throw new Error('No control channel');
      return toControlState(await state());
    },
    async injectFault(scenario, stubborn, intensity) {
      const res = await transport.request('POST', '/control/fault', {
        scenario,
        stubborn,
        intensity,
      });
      if (res.status >= 300) throw new Error(`fault injection failed: HTTP ${res.status}`);
      return state();
    },
    async reset() {
      const res = await transport.request('POST', '/control/reset', {});
      if (res.status >= 300) throw new Error(`reset failed: HTTP ${res.status}`);
      return state();
    },
    state,
  };
}

/** Monitoring-engine probe through the SSRF guard. */
export function createHttpProbe(allowedHosts: readonly string[]): HttpProbe {
  return {
    async probe(req) {
      const started = Date.now();
      try {
        const res = await safeFetch(req.url, {
          headers: req.headers,
          timeoutMs: req.timeoutMs,
          allowedHosts,
        });
        let body: unknown;
        try {
          body = res.json();
        } catch {
          body = undefined;
        }
        return { statusCode: res.status, durationMs: res.elapsedMs, body };
      } catch (err) {
        return {
          statusCode: null,
          durationMs: Date.now() - started,
          error: (err as Error).message,
        };
      }
    },
  };
}

/**
 * Verification probe: independent of the healing path (direct /health + one business
 * endpoint, several requests to estimate error rate).
 */
export function createHealthProbe(
  probe: HttpProbe,
  appTarget: (
    applicationId: string,
  ) => Promise<{ baseUrl: string; healthEndpoint: string; endpoints: string[] } | null>,
): HealthProbe {
  return {
    async sample(applicationId): Promise<HealthSample> {
      const t = await appTarget(applicationId);
      if (!t) {
        return {
          healthOk: false,
          endpointAvailable: false,
          responseTime: null,
          errorRate: null,
          cpuUsage: null,
          memoryUsage: null,
          status: 'unknown',
        };
      }
      const url = (p: string) => new URL(p, t.baseUrl).toString();
      const business = t.endpoints[t.endpoints.length - 1] ?? t.healthEndpoint;
      const [health, ...calls] = await Promise.all([
        probe.probe({ url: url(t.healthEndpoint), timeoutMs: 5_000 }),
        ...Array.from({ length: 4 }, () => probe.probe({ url: url(business), timeoutMs: 5_000 })),
      ]);
      const ok = (s: number | null) => s !== null && s >= 200 && s < 400;
      const failures = calls.filter((c) => !ok(c.statusCode)).length;
      const latencies = calls.map((c) => c.durationMs);
      const body = (health?.body ?? {}) as {
        cpu?: number;
        memory?: number;
        cpuUsage?: number;
        memoryUsage?: number;
      };
      const healthOk = ok(health?.statusCode ?? null);
      const errorRate = Math.round((failures / calls.length) * 1000) / 10;
      return {
        healthOk,
        endpointAvailable: calls.some((c) => ok(c.statusCode)),
        responseTime: Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length),
        errorRate,
        cpuUsage: body.cpuUsage ?? body.cpu ?? null,
        memoryUsage: body.memoryUsage ?? body.memory ?? null,
        status: healthOk && errorRate === 0 ? 'healthy' : healthOk ? 'degraded' : 'unhealthy',
      };
    },
  };
}

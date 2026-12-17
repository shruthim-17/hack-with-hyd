import os from 'node:os';

export interface CpuTimes {
  idle: number;
  total: number;
}

export interface HostSource {
  cpus(): Array<{ times: { user: number; nice: number; sys: number; idle: number; irq: number } }>;
  totalmem(): number;
  freemem(): number;
}

export const nodeHost: HostSource = {
  cpus: () => os.cpus(),
  totalmem: () => os.totalmem(),
  freemem: () => os.freemem(),
};

export function readCpuTimes(host: HostSource): CpuTimes {
  let idle = 0;
  let total = 0;
  for (const c of host.cpus()) {
    const t = c.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total };
}

const round1 = (n: number): number => Math.round(n * 10) / 10;
const clampPct = (n: number): number => Math.min(100, Math.max(0, round1(n)));

/** Host CPU % (all cores, between samples) and memory % from the os module. */
export class HostSampler {
  private prev: CpuTimes;

  constructor(private readonly host: HostSource = nodeHost) {
    this.prev = readCpuTimes(host);
  }

  sample(): { cpuUsage: number; memoryUsage: number } {
    const cur = readCpuTimes(this.host);
    const dTotal = cur.total - this.prev.total;
    const dIdle = cur.idle - this.prev.idle;
    this.prev = cur;
    const cpuUsage = dTotal > 0 ? clampPct((1 - dIdle / dTotal) * 100) : 0;
    const total = this.host.totalmem();
    const memoryUsage = total > 0 ? clampPct((1 - this.host.freemem() / total) * 100) : 0;
    return { cpuUsage, memoryUsage };
  }
}

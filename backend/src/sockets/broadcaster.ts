import {
  DEFAULTS,
  ROOMS,
  socketPayloadSchemas,
  type SocketEventName,
  type SocketPayloads,
} from '@phoenix/shared';
import type { Logger } from '../middleware/logger';

export interface BroadcastOptions {
  /** Target room(s). Defaults to `all`. */
  room?: string | string[];
}

/** Validated, typed event fan-out used by every service (no direct io.emit elsewhere). */
export interface Broadcaster {
  broadcast<E extends SocketEventName>(event: E, payload: SocketPayloads[E], opts?: BroadcastOptions): boolean;
  /** At most one event per key per throttle window (e.g. 1 metric/app/s). */
  broadcastThrottled<E extends SocketEventName>(
    key: string,
    event: E,
    payload: SocketPayloads[E],
    opts?: BroadcastOptions,
  ): boolean;
}

export type EmitFn = (rooms: string[], event: SocketEventName, payload: unknown) => void;

/** Returns `(key) => boolean`: true when the key may fire now. */
export function createThrottle(windowMs: number = DEFAULTS.socketThrottleMs, now: () => number = Date.now) {
  const last = new Map<string, number>();
  return (key: string): boolean => {
    const t = now();
    const prev = last.get(key);
    if (prev !== undefined && t - prev < windowMs) return false;
    last.set(key, t);
    if (last.size > 10_000) {
      for (const [k, v] of last) if (t - v >= windowMs) last.delete(k);
    }
    return true;
  };
}

/**
 * Builds a broadcaster that validates every payload against `socketPayloadSchemas` before
 * emitting. Invalid payloads are dropped and logged (never sent).
 */
export function createBroadcaster(
  emit: EmitFn,
  opts: { logger?: Logger; throttleMs?: number; now?: () => number } = {},
): Broadcaster {
  const throttle = createThrottle(opts.throttleMs ?? DEFAULTS.socketThrottleMs, opts.now);
  const broadcast = <E extends SocketEventName>(event: E, payload: SocketPayloads[E], o: BroadcastOptions = {}): boolean => {
    const schema = socketPayloadSchemas[event];
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      opts.logger?.warn(
        { event, issues: parsed.error.issues.slice(0, 5).map((i) => ({ path: i.path.join('.'), message: i.message })) },
        'dropped invalid socket payload',
      );
      return false;
    }
    const rooms = o.room === undefined ? [ROOMS.all] : Array.isArray(o.room) ? o.room : [o.room];
    emit(rooms, event, parsed.data);
    return true;
  };
  return {
    broadcast,
    broadcastThrottled(key, event, payload, o) {
      if (!throttle(`${event}:${key}`)) return false;
      return broadcast(event, payload, o);
    },
  };
}

/** Broadcaster that validates but emits nowhere (scripts, workers without a socket server). */
export function createDetachedBroadcaster(logger?: Logger): Broadcaster {
  return createBroadcaster(() => undefined, { logger });
}

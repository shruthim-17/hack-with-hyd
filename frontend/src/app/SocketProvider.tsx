import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { io, type Socket } from 'socket.io-client';
import { toast } from 'sonner';
import {
  CLIENT_EVENTS,
  SOCKET_EVENTS,
  type ClientToServerEvents,
  type ServerToClientEvents,
  type SocketEventName,
} from '@phoenix/shared';
import { apiClient } from '@/lib/api/client';
import { tokenStore } from '@/lib/api/tokenStore';
import {
  applySocketEvent,
  parseSocketPayload,
  type SocketSideEffects,
} from '@/lib/socket/cacheSync';
import { useAuth } from './authContext';
import { SocketContext, type SocketContextValue, type SocketState } from './socketContext';

type PhoenixSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

const ALL_EVENTS = Object.values(SOCKET_EVENTS) as SocketEventName[];

export interface SocketProviderProps {
  children: ReactNode;
  /** Injected in tests. */
  factory?: (token: () => string | null) => PhoenixSocket;
}

const defaultFactory = (token: () => string | null): PhoenixSocket =>
  io({
    path: '/socket.io',
    autoConnect: false,
    withCredentials: true,
    auth: (cb) => cb({ token: token() }),
    reconnection: true,
    reconnectionDelay: 1_000,
    reconnectionDelayMax: 10_000,
    randomizationFactor: 0.5,
  });

/**
 * One authenticated socket per session. Events are Zod-validated and written straight into the
 * TanStack cache (cacheSync). On reconnect every query is invalidated so missed events are recovered.
 */
export function SocketProvider({ children, factory = defaultFactory }: SocketProviderProps) {
  const qc = useQueryClient();
  const { status } = useAuth();
  const [state, setState] = useState<SocketState>('idle');
  const [announcement, setAnnouncement] = useState<SocketContextValue['announcement']>(null);
  const socketRef = useRef<PhoenixSocket | null>(null);
  const subs = useRef(new Map<string, number>());

  useEffect(() => {
    if (status !== 'authenticated') return;
    const socket = factory(() => tokenStore.get());
    socketRef.current = socket;
    let everConnected = false;
    let counter = 0;

    const fx: SocketSideEffects = {
      announce: (message, urgent = false) => setAnnouncement({ id: ++counter, message, urgent }),
      toast: (kind, message) => {
        if (kind === 'error') toast.error(message);
        else if (kind === 'success') toast.success(message);
        else if (kind === 'warning') toast.warning(message);
        else toast(message);
      },
    };

    let active = true;
    queueMicrotask(() => {
      if (active) setState('connecting');
    });
    socket.on('connect', () => {
      setState('live');
      if (everConnected) void qc.invalidateQueries();
      everConnected = true;
      for (const id of subs.current.keys()) socket.emit(CLIENT_EVENTS.SUBSCRIBE_INCIDENT, id);
    });
    socket.on('disconnect', (reason) => {
      setState(reason === 'io client disconnect' ? 'offline' : 'reconnecting');
    });
    socket.on('connect_error', (err) => {
      setState(everConnected ? 'reconnecting' : 'connecting');
      if (/unauth|jwt|token/i.test(err.message)) {
        apiClient
          .refresh()
          .then(() => socket.connect())
          .catch(() => setState('offline'));
      }
    });
    socket.io.on('reconnect_attempt', () => setState('reconnecting'));

    for (const event of ALL_EVENTS) {
      // socket.io's generic typing can't express "any of these" listeners; payload is validated below.
      (socket as unknown as Socket).on(event, (raw: unknown) => {
        const payload = parseSocketPayload(event, raw);
        if (payload) applySocketEvent(qc, event, payload, fx);
      });
    }
    socket.connect();

    return () => {
      active = false;
      socket.removeAllListeners();
      socket.io.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
      setState('idle');
    };
  }, [status, factory, qc]);

  const subscribeIncident = useCallback((incidentId: string) => {
    const count = subs.current.get(incidentId) ?? 0;
    subs.current.set(incidentId, count + 1);
    if (count === 0) socketRef.current?.emit(CLIENT_EVENTS.SUBSCRIBE_INCIDENT, incidentId);
    return () => {
      const c = (subs.current.get(incidentId) ?? 1) - 1;
      if (c <= 0) {
        subs.current.delete(incidentId);
        socketRef.current?.emit(CLIENT_EVENTS.UNSUBSCRIBE_INCIDENT, incidentId);
      } else subs.current.set(incidentId, c);
    };
  }, []);

  const value = useMemo(
    () => ({ state, subscribeIncident, announcement }),
    [state, subscribeIncident, announcement],
  );
  return <SocketContext.Provider value={value}>{children}</SocketContext.Provider>;
}

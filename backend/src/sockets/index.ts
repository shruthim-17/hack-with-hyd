import type { Server as HttpServer } from 'node:http';
import { Server, type Socket } from 'socket.io';
import {
  CLIENT_EVENTS,
  ROOMS,
  objectIdSchema,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from '@phoenix/shared';
import type { Logger } from '../middleware/logger';
import type { AuthUser } from '../middleware/types';
import { verifyAccessToken } from '../services/tokenService';
import { createBroadcaster, type Broadcaster } from './broadcaster';

export * from './broadcaster';

interface SocketData {
  user: AuthUser;
}

export type PhoenixIo = Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;
type PhoenixSocket = Socket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;

export interface SocketServerOptions {
  jwtSecret: string;
  corsOrigin: string | string[];
  logger?: Logger;
  throttleMs?: number;
  /** Max incident rooms a single socket may join. */
  maxIncidentRooms?: number;
}

export interface SocketServer {
  io: PhoenixIo;
  broadcaster: Broadcaster;
  close(): Promise<void>;
}

/** Extracts the access token from `auth.token` or an `Authorization: Bearer` header. */
function tokenFrom(socket: PhoenixSocket): string | undefined {
  const auth = socket.handshake.auth as { token?: unknown } | undefined;
  if (typeof auth?.token === 'string') return auth.token.replace(/^Bearer\s+/i, '');
  const header = socket.handshake.headers.authorization;
  if (typeof header === 'string' && /^Bearer\s+/i.test(header)) return header.replace(/^Bearer\s+/i, '');
  return undefined;
}

/**
 * Socket.IO server with JWT handshake auth (spec §16). Every socket joins `all` and
 * `role:<ROLE>`; clients may subscribe to `incident:<id>` rooms.
 */
export function createSocketServer(httpServer: HttpServer, opts: SocketServerOptions): SocketServer {
  const io: PhoenixIo = new Server(httpServer, {
    cors: { origin: opts.corsOrigin, credentials: true },
    maxHttpBufferSize: 64 * 1024,
    serveClient: false,
  });
  const maxRooms = opts.maxIncidentRooms ?? 50;

  io.use((socket, next) => {
    const token = tokenFrom(socket);
    const user = token ? verifyAccessToken(token, { secret: opts.jwtSecret }) : null;
    if (!user) return next(new Error('UNAUTHENTICATED'));
    socket.data.user = user;
    next();
  });

  io.on('connection', (socket) => {
    const { user } = socket.data;
    void socket.join([ROOMS.all, ROOMS.role(user.role)]);
    opts.logger?.debug({ socketId: socket.id, userId: user.id }, 'socket connected');

    socket.on(CLIENT_EVENTS.SUBSCRIBE_INCIDENT, (incidentId: unknown) => {
      const id = objectIdSchema.safeParse(incidentId);
      if (!id.success) return;
      const joined = [...socket.rooms].filter((r) => r.startsWith('incident:')).length;
      if (joined >= maxRooms) return;
      void socket.join(ROOMS.incident(id.data));
    });
    socket.on(CLIENT_EVENTS.UNSUBSCRIBE_INCIDENT, (incidentId: unknown) => {
      const id = objectIdSchema.safeParse(incidentId);
      if (id.success) void socket.leave(ROOMS.incident(id.data));
    });
  });

  const broadcaster = createBroadcaster(
    (rooms, event, payload) => {
      // Typed emit through the untyped path: payload was validated against its schema.
      (io.to(rooms) as unknown as { emit(e: string, p: unknown): void }).emit(event, payload);
    },
    { logger: opts.logger, throttleMs: opts.throttleMs },
  );

  return {
    io,
    broadcaster,
    /** Disconnects all sockets. Does not close the HTTP server (server.ts owns that). */
    close: async () => {
      io.disconnectSockets(true);
      io.engine.close();
    },
  };
}

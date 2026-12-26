// Socket.IO wiring: typed server on the Fastify HTTP server, cookie-authenticated handshake, adapters
// from real sockets to the transport-agnostic handlers in boardSocket.ts.
//
// With REDIS_URL the Redis adapter fans broadcasts out to every replica and `serverSideEmit` carries
// role changes / access revocations between nodes. Without it the in-memory adapter is used and the
// process behaves as a single-replica server.

import { createAdapter } from "@socket.io/redis-adapter";
import type { FastifyInstance } from "fastify";
import type Redis from "ioredis";
import { Server, type Socket } from "socket.io";
import type {
  ClientToServerEvents,
  InterServerEvents,
  ServerToClientEvents,
  SocketData,
} from "../../shared/socket";
import type { Board, Element, Id, Role } from "../../shared/types";
import { userFromRequestCookie } from "../auth/session";
import { config } from "../lib/config";
import { createRealtimeRedis, redisKey } from "../lib/redis";
import { redactElementForRole } from "../services/elementView";
import { attachHandlers, boardRoom, defaultDeps, drainSocketHandlers, roleRoom, type SocketLike } from "./boardSocket";

export type IoServer = Server<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>;
type IoSocket = Socket<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>;

export interface Realtime {
  io: IoServer;
  notifyBoardRenamed(boardId: Id, title: string, rev: number): void;
  notifyBoardBackground(boardId: Id, board: Board): void;
  notifyElementsCreated(boardId: Id, elements: Element[], rev: number): void;
  notifyElementUpdated(boardId: Id, element: Element, rev: number): void;
  notifyRoleChanged(boardId: Id, userId: Id, role: Role): Promise<void>;
  notifyAccessRevoked(boardId: Id, userId: Id): Promise<void>;
  close(): Promise<void>;
}

let current: Realtime | null = null;

function adaptSocket(socket: IoSocket): SocketLike {
  const emitRaw = socket.emit.bind(socket) as unknown as (event: string, payload: unknown) => void;
  const onRaw = socket.on.bind(socket) as unknown as (
    event: string,
    handler: (...args: unknown[]) => void,
  ) => void;
  return {
    id: socket.id,
    get data(): SocketData {
      return socket.data;
    },
    on: (event, handler) => onRaw(event, handler),
    emit: (event, payload) => emitRaw(event, payload),
    join: (room) => socket.join(room),
    leave: (room) => socket.leave(room),
    to: (room) => {
      const operator = socket.to(room);
      const emitToRoom = operator.emit.bind(operator) as unknown as (event: string, payload: unknown) => void;
      return { emit: (event, payload) => emitToRoom(event, payload) };
    },
  };
}

/** The subset of a Socket.IO socket a role change or revocation touches; fake sockets in tests match it. */
export interface TargetedSocket {
  data: { user: { id: Id }; role?: Role };
  emit(event: string, payload: unknown): void;
  join(room: string): void | Promise<void>;
  leave(room: string): void | Promise<void>;
  disconnect(close?: boolean): void;
}

/**
 * Moves `userId`'s sockets to the new role room and announces the change. Redaction uses
 * `socket.data.role`, so it must follow the DB role; authorization still re-reads the DB per mutation.
 */
export async function applyRoleChange(
  sockets: readonly TargetedSocket[],
  boardId: Id,
  userId: Id,
  role: Role,
): Promise<void> {
  for (const socket of sockets) {
    if (socket.data.user.id !== userId) continue;
    const previous = socket.data.role;
    if (previous !== undefined && previous !== role) await socket.leave(roleRoom(boardId, previous));
    await socket.join(roleRoom(boardId, role));
    socket.data.role = role;
    socket.emit("board.role_changed", { role });
  }
}

/** Tells `userId`'s sockets on this node that their access is gone and closes them. */
export async function revokeAccess(
  sockets: readonly TargetedSocket[],
  boardId: Id,
  userId: Id,
): Promise<void> {
  for (const socket of sockets) {
    if (socket.data.user.id !== userId) continue;
    socket.emit("board.access_revoked", {});
    if (socket.data.role !== undefined) await socket.leave(roleRoom(boardId, socket.data.role));
    await socket.leave(boardRoom(boardId));
    // boardId stays on socket.data so the disconnect handler still drops presence and tells the room.
    socket.disconnect(true);
  }
}

/** Applies a role change to the sockets of this node; called locally and for events from other nodes. */
async function applyRoleChangeLocally(io: IoServer, boardId: Id, userId: Id, role: Role): Promise<void> {
  await applyRoleChange(await io.local.in(boardRoom(boardId)).fetchSockets(), boardId, userId, role);
}

async function revokeAccessLocally(io: IoServer, boardId: Id, userId: Id): Promise<void> {
  await revokeAccess(await io.local.in(boardRoom(boardId)).fetchSockets(), boardId, userId);
}

/**
 * Creates a Socket.IO server bound to `app`: websocket-only transport (long-polling would need
 * sticky sessions across replicas), Redis adapter when configured, and cross-node handlers for
 * role changes / access revocation.
 */
export function createRealtime(app: FastifyInstance): Realtime {
  const io: IoServer = new Server(app.server, { path: "/socket.io", transports: ["websocket"] });
  const redisClients: Redis[] = [];
  const clustered = config.redis.url !== "";

  if (clustered) {
    const pubClient = createRealtimeRedis(false);
    const subClient = createRealtimeRedis(true);
    redisClients.push(pubClient, subClient);
    io.adapter(createAdapter(pubClient, subClient, { key: redisKey("socket.io") }));
    // `io.on` also receives inter-server events published by other nodes.
    io.on("board:role_changed", (payload) => {
      if (typeof payload !== "object" || payload === null) return;
      void applyRoleChangeLocally(io, payload.boardId, payload.userId, payload.role);
    });
    io.on("board:access_revoked", (payload) => {
      if (typeof payload !== "object" || payload === null) return;
      void revokeAccessLocally(io, payload.boardId, payload.userId);
    });
  }

  io.use((socket, next) => {
    userFromRequestCookie(socket.handshake.headers.cookie)
      .then((user) => {
        if (!user) {
          next(new Error("unauthenticated"));
          return;
        }
        socket.data.user = user;
        next();
      })
      .catch(() => next(new Error("unauthenticated")));
  });

  io.on("connection", (socket) => {
    attachHandlers(adaptSocket(socket), defaultDeps);
  });

  const realtime: Realtime = {
    io,
    notifyBoardRenamed(boardId, title, rev) {
      io.to(boardRoom(boardId)).emit("board.renamed", { title, rev });
    },
    notifyBoardBackground(boardId, board) {
      io.to(boardRoom(boardId)).emit("board.background", { background: board.background, rev: board.rev });
    },
    notifyElementsCreated(boardId, elements, rev) {
      for (const element of elements) {
        for (const role of ["teacher", "student"] as const) {
          io.to(roleRoom(boardId, role)).emit("element.created", { element: redactElementForRole(element, role), rev });
        }
      }
    },
    notifyElementUpdated(boardId, element, rev) {
      for (const role of ["teacher", "student"] as const) {
        io.to(roleRoom(boardId, role)).emit("element.updated", { element: redactElementForRole(element, role), rev });
      }
    },
    async notifyRoleChanged(boardId, userId, role) {
      // Apply here first so the caller's own node is never dependent on a Redis round trip.
      await applyRoleChangeLocally(io, boardId, userId, role);
      if (clustered) io.serverSideEmit("board:role_changed", { boardId, userId, role });
    },
    async notifyAccessRevoked(boardId, userId) {
      await revokeAccessLocally(io, boardId, userId);
      if (clustered) io.serverSideEmit("board:access_revoked", { boardId, userId });
    },
    async close() {
      // Close Socket.IO first (its disconnect handlers drop presence and broadcast leave events),
      // drain that async work, and only then quit the Redis clients it was using.
      await io.close().catch(() => undefined);
      await drainSocketHandlers();
      const clients = redisClients.splice(0);
      await Promise.allSettled(
        clients.map(async (client) => {
          if (client.status === "end") return;
          try {
            await client.quit();
          } catch {
            client.disconnect();
          }
        }),
      );
    },
  };
  return realtime;
}

/** Production entry point: one realtime instance per process, reached by the module-level notifiers. */
export function createIo(app: FastifyInstance): IoServer {
  const realtime = createRealtime(app);
  current = realtime;
  return realtime.io;
}

export async function closeIo(): Promise<void> {
  const realtime = current;
  current = null;
  if (realtime !== null) await realtime.close();
}

export function notifyBoardRenamed(boardId: Id, title: string, rev: number): void {
  current?.notifyBoardRenamed(boardId, title, rev);
}

export function notifyBoardBackground(boardId: Id, board: Board): void {
  current?.notifyBoardBackground(boardId, board);
}

export function notifyElementsCreated(boardId: Id, elements: Element[], rev: number): void {
  current?.notifyElementsCreated(boardId, elements, rev);
}

export function notifyElementUpdated(boardId: Id, element: Element, rev: number): void {
  current?.notifyElementUpdated(boardId, element, rev);
}

export function notifyRoleChanged(boardId: Id, userId: Id, role: Role): Promise<void> {
  return current?.notifyRoleChanged(boardId, userId, role) ?? Promise.resolve();
}

export function notifyAccessRevoked(boardId: Id, userId: Id): Promise<void> {
  return current?.notifyAccessRevoked(boardId, userId) ?? Promise.resolve();
}

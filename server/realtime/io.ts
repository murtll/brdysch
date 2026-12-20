// Socket.IO wiring: typed server on the Fastify HTTP server, cookie-authenticated handshake, adapters
// from real sockets to the transport-agnostic handlers in boardSocket.ts.

import type { FastifyInstance } from "fastify";
import { Server, type Socket } from "socket.io";
import type {
  ClientToServerEvents,
  InterServerEvents,
  ServerToClientEvents,
  SocketData,
} from "../../shared/socket";
import type { Element, Id, Role } from "../../shared/types";
import { userFromRequestCookie } from "../auth/session";
import { redactElementForRole } from "../services/elementView";
import { attachHandlers, boardRoom, defaultDeps, type RoomRecipient, type SocketLike } from "./boardSocket";

export type IoServer = Server<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>;
type IoSocket = Socket<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>;

let ioServer: IoServer | null = null;

export function createIo(app: FastifyInstance): IoServer {
  // No cors option: the client is served from the same origin (Vite proxies /socket.io in dev).
  const io: IoServer = new Server(app.server, { path: "/socket.io" });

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

  ioServer = io;
  return io;
}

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

const roomRecipients = (boardId: Id, excludeConnectionId: string): RoomRecipient[] => {
  const io = ioServer;
  if (!io) return [];
  const recipients: RoomRecipient[] = [];
  for (const socket of io.sockets.sockets.values()) {
    if (socket.id === excludeConnectionId) continue;
    if (!socket.rooms.has(boardRoom(boardId))) continue;
    recipients.push({
      id: socket.id,
      role: socket.data.role ?? null,
      emit: (event, payload) => {
        const emitRaw = socket.emit.bind(socket) as unknown as (event: string, payload: unknown) => void;
        emitRaw(event, payload);
      },
    });
  }
  return recipients;
};

export function registerBoardSocket(io: IoServer): void {
  io.on("connection", (socket) => {
    attachHandlers(adaptSocket(socket), { ...defaultDeps, roomRecipients });
  });
}

export function notifyBoardRenamed(boardId: Id, title: string, rev: number): void {
  ioServer?.to(boardRoom(boardId)).emit("board.renamed", { title, rev });
}

/** REST batch creation bypasses the socket handlers, so peers learn about every row from here. */
export function notifyElementsCreated(boardId: Id, elements: Element[], rev: number): void {
  const io = ioServer;
  if (!io) return;
  for (const socket of io.sockets.sockets.values()) {
    if (!socket.rooms.has(boardRoom(boardId))) continue;
    const role = socket.data.role ?? null;
    for (const element of elements) {
      socket.emit("element.created", { element: redactElementForRole(element, role), rev });
    }
  }
}

export async function notifyRoleChanged(boardId: Id, userId: Id, role: Role): Promise<void> {
  const io = ioServer;
  if (!io) return;
  for (const socket of await io.in(boardRoom(boardId)).fetchSockets()) {
    if (socket.data.user.id !== userId) continue;
    socket.data.role = role;
    socket.emit("board.role_changed", { role });
  }
}

export async function notifyAccessRevoked(boardId: Id, userId: Id): Promise<void> {
  const io = ioServer;
  if (!io) return;
  for (const socket of await io.in(boardRoom(boardId)).fetchSockets()) {
    if (socket.data.user.id !== userId) continue;
    socket.emit("board.access_revoked", {});
    await socket.leave(boardRoom(boardId));
    // boardId stays on socket.data so the disconnect handler still drops presence and tells the room.
    socket.disconnect(true);
  }
}

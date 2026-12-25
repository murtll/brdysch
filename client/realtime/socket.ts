import type { ClientToServerEvents, DrawPreviewPayload, MutAck, ServerToClientEvents } from "@shared/socket";
import type { Element, ElementPatch, Id, WidgetAction, WidgetResponsePayload } from "@shared/types";
import { io, type Socket } from "socket.io-client";
import { createControlQueue } from "@/realtime/controlQueue";

export const socket: Socket<ServerToClientEvents, ClientToServerEvents> = io({
  path: "/socket.io",
  // WebSocket only: polling would need sticky sessions across server replicas (the app is online-only).
  transports: ["websocket"],
  autoConnect: false,
  withCredentials: true,
  reconnection: true,
  reconnectionDelay: 500,
  reconnectionDelayMax: 5000,
  timeout: 10_000,
});

// Ack-less offlining: a mutation attempted while the socket is down resolves instead of hanging.
function call(send: (ack: (res: MutAck) => void) => void): Promise<MutAck> {
  return new Promise<MutAck>((resolve) => {
    if (!socket.connected) {
      resolve({ ok: false, error: "internal_error" });
      return;
    }
    send(resolve);
  });
}

export function emitElementCreate(element: Element): Promise<MutAck> {
  return call((ack) => socket.emit("element.create", { element }, ack));
}

export function emitElementUpdate(id: Id, patch: ElementPatch, baseVersion: number): Promise<MutAck> {
  return call((ack) => socket.emit("element.update", { id, patch, baseVersion }, ack));
}

export function emitElementDelete(id: Id): Promise<MutAck> {
  return call((ack) => socket.emit("element.delete", { id }, ack));
}

export function emitWidgetControl(elementId: Id, action: WidgetAction): Promise<MutAck> {
  return call((ack) => socket.emit("widget.control", { elementId, action }, ack));
}

/** Live settings edits: coalesced per element so every change reaches the server without pile-ups. */
export const emitWidgetControlLive = createControlQueue(emitWidgetControl);

export function emitWidgetRespond(elementId: Id, response: WidgetResponsePayload): Promise<MutAck> {
  return call((ack) => socket.emit("widget.respond", { elementId, response }, ack));
}

/** Presence channel: raw emitters, the caller owns throttling (CURSOR_THROTTLE_MS). */
export function emitCursorMove(x: number, y: number): void {
  if (!socket.connected) return;
  socket.emit("cursor.move", { x, y });
}

/** Live drawing preview; `null` clears the overlay on peers. The caller owns throttling. */
export function emitDrawPreview(payload: DrawPreviewPayload | null): void {
  if (!socket.connected) return;
  socket.emit("draw.preview", payload);
}

export function emitSelectionSet(elementIds: Id[]): void {
  if (!socket.connected) return;
  socket.emit("selection.set", { elementIds: elementIds.slice(0, 200) });
}

// Transport-agnostic Socket.IO handlers (§8). Deliberately free of `socket.io` imports so the whole
// protocol can be driven against a fake socket in tests; server/realtime/io.ts adapts real sockets.

import { can, type BoardAction } from "../../shared/permissions";
import type {
  ClientToServerEvents,
  DrawPreviewPayload,
  JoinAck,
  MutAck,
  PresenceDrawEvent,
  ServerToClientEvents,
  SocketData,
} from "../../shared/socket";
import type {
  ApiErrorCode,
  Element,
  ElementPatch,
  Id,
  Role,
  WidgetAction,
  WidgetResponsePayload,
} from "../../shared/types";
import { findBoard } from "../db/boards";
import { getBoardSnapshot, getRole } from "../services/boards";
import { redactElementForRole } from "../services/elementView";
import { isInteractiveWidgetAction } from "../../shared/widgets";
import { createElementAsUser, deleteElementAsUser, updateElementAsUser } from "../services/elements";
import { applyWidgetControl, getWidgetResponses, submitWidgetResponse } from "../services/widgets";
import { isStrokeDash } from "../../shared/stroke";
import { presence as presenceSingleton, type PresenceStore } from "./presence";

export function boardRoom(boardId: Id): string {
  return `board:${boardId}`;
}

/** Role sub-room: element payloads differ only by role, so a broadcast is one emit per role, not per socket. */
export function roleRoom(boardId: Id, role: Role): string {
  return `board:${boardId}:role:${role}`;
}

export type InboundEvent = keyof ClientToServerEvents | "disconnect";

export interface SocketLike {
  id: string;
  data: SocketData;
  on(event: InboundEvent, handler: (...args: unknown[]) => void): void;
  emit(event: keyof ServerToClientEvents, payload: unknown): void;
  join(room: string): void | Promise<void>;
  leave(room: string): void | Promise<void>;
  to(room: string): { emit(event: keyof ServerToClientEvents, payload: unknown): void };
}

export interface Deps {
  getRole: typeof getRole;
  boardRev: (boardId: Id) => Promise<number | null>;
  joinBoard: typeof getBoardSnapshot;
  createElement: typeof createElementAsUser;
  updateElement: typeof updateElementAsUser;
  deleteElement: typeof deleteElementAsUser;
  widgetControl: typeof applyWidgetControl;
  widgetRespond: typeof submitWidgetResponse;
  widgetResponses: typeof getWidgetResponses;
  presence: PresenceStore;
}

export const defaultDeps: Deps = {
  getRole,
  boardRev: async (boardId) => {
    const board = await findBoard(boardId);
    return board ? board.rev : null;
  },
  joinBoard: getBoardSnapshot,
  createElement: createElementAsUser,
  updateElement: updateElementAsUser,
  deleteElement: deleteElementAsUser,
  widgetControl: applyWidgetControl,
  widgetRespond: submitWidgetResponse,
  widgetResponses: getWidgetResponses,
  presence: presenceSingleton,
};

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function ackOf<T>(value: unknown): (res: T) => void {
  return typeof value === "function" ? (value as (res: T) => void) : () => {};
}

function broadcast(sock: SocketLike, event: keyof ServerToClientEvents, payload: unknown): void {
  sock.emit(event, payload);
  const boardId = sock.data.boardId;
  if (boardId !== undefined) sock.to(boardRoom(boardId)).emit(event, payload);
}

// Element payloads are redacted per recipient role: students never receive locked content or
// fillGaps answers, while the sender (who may be the teacher) gets the full element back. Redaction
// depends only on the role, so peers are reached through the role sub-rooms: two emits regardless of
// how many sockets are in the board.
function broadcastElement(
  sock: SocketLike,
  event: "element.created" | "element.updated",
  element: Element,
  rev: number,
  senderRole: Role | null,
): void {
  const payloadFor = (role: Role | null) => ({ element: redactElementForRole(element, role), rev });
  sock.emit(event, payloadFor(senderRole));
  const boardId = sock.data.boardId;
  if (boardId === undefined) return;
  for (const role of ["teacher", "student"] as const) {
    const payload = payloadFor(role);
    // `sock.to` skips the sender, so a socket never gets the element twice.
    sock.to(roleRoom(boardId, role)).emit(event, payload);
  }
}

interface MutationContext {
  boardId: Id;
  userId: Id;
  role: Role;
}

// Role is re-read from board_members on every mutation — never trusted from socket.data.
async function gate(
  sock: SocketLike,
  deps: Deps,
  action: BoardAction,
): Promise<{ ok: true; ctx: MutationContext } | { ok: false; error: ApiErrorCode }> {
  const boardId = sock.data.boardId;
  if (boardId === undefined) return { ok: false, error: "forbidden" };
  const userId = sock.data.user.id;
  let role: Role | null;
  try {
    role = await deps.getRole(boardId, userId);
  } catch {
    return { ok: false, error: "internal_error" };
  }
  if (role === null || !can(role, action)) return { ok: false, error: "forbidden" };
  return { ok: true, ctx: { boardId, userId, role } };
}

async function leaveBoard(sock: SocketLike, deps: Deps): Promise<void> {
  const boardId = sock.data.boardId;
  if (boardId === undefined) return;
  const role = sock.data.role;
  await deps.presence.remove(sock.id);
  // Clear any in-flight stroke so it does not stay frozen on peers after the drawer leaves.
  sock.to(boardRoom(boardId)).emit("presence.draw", { connectionId: sock.id, userId: sock.data.user.id, preview: null });
  sock.to(boardRoom(boardId)).emit("presence.leave", { connectionId: sock.id });
  sock.data.boardId = undefined;
  sock.data.role = undefined;
  if (role !== undefined) await sock.leave(roleRoom(boardId, role));
  await sock.leave(boardRoom(boardId));
}

async function handleJoin(sock: SocketLike, deps: Deps, rawPayload: unknown, rawAck: unknown): Promise<void> {
  const ack = ackOf<JoinAck>(rawAck);
  const { boardId, sinceRev } = (rawPayload ?? {}) as { boardId?: unknown; sinceRev?: unknown };
  if (!isNonEmptyString(boardId)) {
    ack({ ok: false, error: "validation_error" });
    return;
  }
  let since: number | undefined;
  if (sinceRev !== undefined) {
    if (!isFiniteNumber(sinceRev) || !Number.isInteger(sinceRev) || sinceRev < 0) {
      ack({ ok: false, error: "validation_error" });
      return;
    }
    since = sinceRev;
  }

  // A socket that is already on this board has the elements it needs; re-joining without a rev is a
  // heartbeat, so it gets an (usually empty) delta from the current rev instead of the whole board.
  const rejoining = sock.data.boardId === boardId && since === undefined;
  if (rejoining) since = (await deps.boardRev(boardId)) ?? undefined;

  let result;
  try {
    result = await deps.joinBoard({ userId: sock.data.user.id, boardId, sinceRev: since });
  } catch {
    ack({ ok: false, error: "internal_error" });
    return;
  }
  if (!result.ok) {
    ack({ ok: false, error: result.error });
    return;
  }

  const alreadyInRoom = sock.data.boardId === boardId;
  if (sock.data.boardId !== undefined && !alreadyInRoom) await leaveBoard(sock, deps);
  // A re-join on the same board can carry a new role (e.g. promoted mid-session); keep the role room in sync.
  if (alreadyInRoom && sock.data.role !== undefined && sock.data.role !== result.role) {
    await sock.leave(roleRoom(boardId, sock.data.role));
  }
  await sock.join(boardRoom(boardId));
  await sock.join(roleRoom(boardId, result.role));
  sock.data.boardId = boardId;
  sock.data.role = result.role;

  const mode: "snapshot" | "delta" = since !== undefined && since <= result.rev ? "delta" : "snapshot";
  ack({
    ok: true,
    mode,
    board: result.board,
    role: result.role,
    rev: result.rev,
    elements: result.elements.map((element) => redactElementForRole(element, result.role)),
    members: result.members,
    self: sock.data.user,
    serverNow: Date.now(),
  });

  // Peers already know about a connection that never left the room, and re-adding it would reset
  // its cursor and selection.
  if (!alreadyInRoom) {
    const self = await deps.presence.add({
      connectionId: sock.id,
      userId: sock.data.user.id,
      boardId,
      name: sock.data.user.name,
      avatarUrl: sock.data.user.avatarUrl,
    });
    for (const peer of await deps.presence.list(boardId)) {
      if (peer.connectionId === sock.id) continue;
      sock.emit("presence.join", {
        connectionId: peer.connectionId,
        userId: peer.userId,
        name: peer.name,
        avatarUrl: peer.avatarUrl,
        color: peer.color,
      });
    }
    sock.to(boardRoom(boardId)).emit("presence.join", {
      connectionId: self.connectionId,
      userId: self.userId,
      name: self.name,
      avatarUrl: self.avatarUrl,
      color: self.color,
    });
  }
}

async function handleCreate(sock: SocketLike, deps: Deps, rawPayload: unknown, rawAck: unknown): Promise<void> {
  const ack = ackOf<MutAck>(rawAck);
  const { element } = (rawPayload ?? {}) as { element?: unknown };
  if (typeof element !== "object" || element === null) {
    ack({ ok: false, error: "validation_error" });
    return;
  }
  const guard = await gate(sock, deps, "element:create");
  if (!guard.ok) {
    ack({ ok: false, error: guard.error });
    return;
  }
  // The joined room owns the board id; a payload can never create into a different board.
  const draft = { ...(element as unknown as Element), boardId: guard.ctx.boardId };

  let result;
  try {
    result = await deps.createElement({ userId: guard.ctx.userId, boardId: guard.ctx.boardId, element: draft });
  } catch {
    ack({ ok: false, error: "internal_error" });
    return;
  }
  if (!result.ok) {
    ack({ ok: false, error: result.error });
    return;
  }
  broadcastElement(sock, "element.created", result.element, result.rev, guard.ctx.role);
  ack({ ok: true, rev: result.rev, element: result.element });
}

async function handleUpdate(sock: SocketLike, deps: Deps, rawPayload: unknown, rawAck: unknown): Promise<void> {
  const ack = ackOf<MutAck>(rawAck);
  const { id, patch, baseVersion } = (rawPayload ?? {}) as { id?: unknown; patch?: unknown; baseVersion?: unknown };
  if (!isNonEmptyString(id) || typeof patch !== "object" || patch === null || !isFiniteNumber(baseVersion)) {
    ack({ ok: false, error: "validation_error" });
    return;
  }
  const guard = await gate(sock, deps, "element:update");
  if (!guard.ok) {
    ack({ ok: false, error: guard.error });
    return;
  }

  let result;
  try {
    result = await deps.updateElement({
      userId: guard.ctx.userId,
      boardId: guard.ctx.boardId,
      id,
      patch: patch as ElementPatch,
      baseVersion,
    });
  } catch {
    ack({ ok: false, error: "internal_error" });
    return;
  }
  if (!result.ok) {
    ack({ ok: false, error: result.error });
    return;
  }
  broadcastElement(sock, "element.updated", result.element, result.rev, guard.ctx.role);
  ack({ ok: true, rev: result.rev, element: result.element, rebased: result.rebased });
}

async function handleDelete(sock: SocketLike, deps: Deps, rawPayload: unknown, rawAck: unknown): Promise<void> {
  const ack = ackOf<MutAck>(rawAck);
  const { id } = (rawPayload ?? {}) as { id?: unknown };
  if (!isNonEmptyString(id)) {
    ack({ ok: false, error: "validation_error" });
    return;
  }
  const guard = await gate(sock, deps, "element:delete");
  if (!guard.ok) {
    ack({ ok: false, error: guard.error });
    return;
  }

  let result;
  try {
    result = await deps.deleteElement({ userId: guard.ctx.userId, boardId: guard.ctx.boardId, id });
  } catch {
    ack({ ok: false, error: "internal_error" });
    return;
  }
  if (!result.ok) {
    ack({ ok: false, error: result.error });
    return;
  }
  broadcast(sock, "element.deleted", { id: result.id, rev: result.rev });
  ack({ ok: true, rev: result.rev });
}

function relayCursor(sock: SocketLike, deps: Deps, rawPayload: unknown): void {
  const boardId = sock.data.boardId;
  if (boardId === undefined) return;
  const { x, y } = (rawPayload ?? {}) as { x?: unknown; y?: unknown };
  if (!isFiniteNumber(x) || !isFiniteNumber(y)) return;
  deps.presence.updateCursor(sock.id, x, y);
  sock.to(boardRoom(boardId)).emit("presence.cursor", { connectionId: sock.id, userId: sock.data.user.id, x, y });
}

const DRAW_KINDS = new Set(["freehand", "arrow"]);
const ARROWHEADS = new Set(["end", "both", "none"]);
const MAX_PREVIEW_POINTS = 4000;

/** Sanitises a live stroke: points are bounded numbers, the colour is a plain string and the kind is known. */
function cleanDrawPreview(raw: unknown): DrawPreviewPayload | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { kind, points, stroke, strokeWidth, arrowhead, strokeDash } = raw as Record<string, unknown>;
  if (typeof kind !== "string" || !DRAW_KINDS.has(kind)) return null;
  if (!Array.isArray(points) || points.length < 4 || points.length > MAX_PREVIEW_POINTS) return null;
  if (!points.every(isFiniteNumber)) return null;
  if (typeof stroke !== "string" || stroke.length > 64) return null;
  const width = isFiniteNumber(strokeWidth) ? Math.min(64, Math.max(0.5, strokeWidth)) : 2;
  const dash = isStrokeDash(strokeDash) ? strokeDash : "solid";
  const base: DrawPreviewPayload = { kind: kind as DrawPreviewPayload["kind"], points, stroke, strokeWidth: width, strokeDash: dash };
  if (kind !== "arrow") return base;
  const head = typeof arrowhead === "string" && ARROWHEADS.has(arrowhead) ? (arrowhead as DrawPreviewPayload["arrowhead"]) : "end";
  return { ...base, arrowhead: head };
}

function relayDrawPreview(sock: SocketLike, rawPayload: unknown): void {
  const boardId = sock.data.boardId;
  if (boardId === undefined) return;
  const event: PresenceDrawEvent = {
    connectionId: sock.id,
    userId: sock.data.user.id,
    preview: rawPayload === null ? null : cleanDrawPreview(rawPayload),
  };
  // A malformed payload is dropped rather than clearing peers' overlays.
  if (rawPayload !== null && event.preview === null) return;
  sock.to(boardRoom(boardId)).emit("presence.draw", event);
}

function relaySelection(sock: SocketLike, deps: Deps, rawPayload: unknown): void {
  const boardId = sock.data.boardId;
  if (boardId === undefined) return;
  const { elementIds } = (rawPayload ?? {}) as { elementIds?: unknown };
  if (!Array.isArray(elementIds)) return;
  const ids = elementIds.filter(isNonEmptyString).slice(0, 200);
  deps.presence.updateSelection(sock.id, ids);
  sock.to(boardRoom(boardId)).emit("presence.selection", {
    connectionId: sock.id,
    userId: sock.data.user.id,
    elementIds: ids,
  });
}

async function emitAggregate(sock: SocketLike, deps: Deps, ctx: MutationContext, elementId: Id): Promise<void> {
  let result;
  try {
    result = await deps.widgetResponses(ctx.userId, ctx.boardId, elementId);
  } catch {
    return;
  }
  if (!result.ok) return;
  broadcast(sock, "widget.aggregate", { aggregate: result.aggregate });
}

async function handleWidgetControl(
  sock: SocketLike,
  deps: Deps,
  rawPayload: unknown,
  rawAck: unknown,
): Promise<void> {
  const ack = ackOf<MutAck>(rawAck);
  const { elementId, action } = (rawPayload ?? {}) as { elementId?: unknown; action?: unknown };
  const { type } = (action ?? {}) as { type?: unknown };
  if (typeof action !== "object" || action === null || !isNonEmptyString(elementId) || !isNonEmptyString(type)) {
    ack({ ok: false, error: "validation_error" });
    return;
  }
  const control = action as unknown as WidgetAction;
  let guard: Awaited<ReturnType<typeof gate>>;
  if (isInteractiveWidgetAction(control.type)) {
    // Shared widget gestures (flip, fillGaps typing/check) are open to every member; the service re-checks.
    const boardId = sock.data.boardId;
    const userId = sock.data.user.id;
    const role = boardId === undefined ? null : await deps.getRole(boardId, userId);
    guard =
      boardId !== undefined && role !== null && (can(role, "widget:control") || can(role, "widget:respond"))
        ? { ok: true, ctx: { boardId, userId, role } }
        : { ok: false, error: "forbidden" };
  } else {
    guard = await gate(sock, deps, "widget:control");
  }
  if (!guard.ok) {
    ack({ ok: false, error: guard.error });
    return;
  }

  let result;
  try {
    result = await deps.widgetControl({
      userId: guard.ctx.userId,
      boardId: guard.ctx.boardId,
      elementId,
      action: control,
    });
  } catch {
    ack({ ok: false, error: "internal_error" });
    return;
  }
  if (!result.ok) {
    ack({ ok: false, error: result.error });
    return;
  }
  broadcastElement(sock, "element.updated", result.element, result.rev, guard.ctx.role);
  // A control that invalidates stored answers ("delete-responses", "new-round") must hand peers a
  // fresh aggregate; the service reports that through its sideEffect.
  if (result.sideEffect !== null) await emitAggregate(sock, deps, guard.ctx, elementId);
  ack({ ok: true, rev: result.rev, element: redactElementForRole(result.element, guard.ctx.role) });
}

async function handleWidgetRespond(
  sock: SocketLike,
  deps: Deps,
  rawPayload: unknown,
  rawAck: unknown,
): Promise<void> {
  const ack = ackOf<MutAck>(rawAck);
  const { elementId, response } = (rawPayload ?? {}) as { elementId?: unknown; response?: unknown };
  const { kind } = (response ?? {}) as { kind?: unknown };
  if (
    !isNonEmptyString(elementId) ||
    typeof response !== "object" ||
    response === null ||
    (kind !== "quiz" && kind !== "matching" && kind !== "scramble" && kind !== "fill-gaps")
  ) {
    ack({ ok: false, error: "validation_error" });
    return;
  }
  const guard = await gate(sock, deps, "widget:respond");
  if (!guard.ok) {
    ack({ ok: false, error: guard.error });
    return;
  }

  let result;
  try {
    result = await deps.widgetRespond({
      userId: guard.ctx.userId,
      boardId: guard.ctx.boardId,
      elementId,
      response: response as unknown as WidgetResponsePayload,
    });
  } catch {
    ack({ ok: false, error: "internal_error" });
    return;
  }
  if (!result.ok) {
    ack({ ok: false, error: result.error });
    return;
  }
  broadcast(sock, "widget.aggregate", { aggregate: result.aggregate });
  ack({ ok: true, rev: result.rev, verdict: result.verdict });
}

export type AttachHandlers = (sock: SocketLike, deps?: Deps) => void;

// In-flight async handler work per process. Shutdown drains it before Redis clients are closed,
// otherwise a disconnect-triggered presence removal/broadcast hits a closed connection.
const inFlight = new Set<Promise<void>>();

function track(task: Promise<unknown>): Promise<void> {
  const settled = task.then(
    () => undefined,
    () => undefined,
  );
  inFlight.add(settled);
  void settled.then(() => inFlight.delete(settled));
  // Returned so callers (and tests awaiting a handler) can wait for it; it never rejects.
  return settled;
}

/** Resolves once every socket handler started so far (including newly spawned ones) has settled. */
export async function drainSocketHandlers(): Promise<void> {
  while (inFlight.size > 0) await Promise.allSettled([...inFlight]);
}

export const attachHandlers: AttachHandlers = (sock, deps = defaultDeps) => {
  sock.on("board.join", (payload, ack) => track(handleJoin(sock, deps, payload, ack)));
  sock.on("board.leave", () => track(leaveBoard(sock, deps)));
  sock.on("element.create", (payload, ack) => track(handleCreate(sock, deps, payload, ack)));
  sock.on("element.update", (payload, ack) => track(handleUpdate(sock, deps, payload, ack)));
  sock.on("element.delete", (payload, ack) => track(handleDelete(sock, deps, payload, ack)));
  sock.on("cursor.move", (payload) => relayCursor(sock, deps, payload));
  sock.on("draw.preview", (payload) => relayDrawPreview(sock, payload));
  sock.on("selection.set", (payload) => relaySelection(sock, deps, payload));
  sock.on("widget.control", (payload, ack) => track(handleWidgetControl(sock, deps, payload, ack)));
  sock.on("widget.respond", (payload, ack) => track(handleWidgetRespond(sock, deps, payload, ack)));
  sock.on("disconnect", () => track(leaveBoard(sock, deps)));
};

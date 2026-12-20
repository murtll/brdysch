import type {
  ApiErrorCode,
  Board,
  Element,
  ElementPatch,
  Id,
  MemberSummary,
  Role,
  UserPublic,
  WidgetAction,
  WidgetAggregate,
  WidgetResponsePayload,
  WidgetVerdict,
} from "./types";

export type JoinAck =
  | {
      ok: true;
      mode: "snapshot" | "delta";
      board: Board;
      role: Role;
      rev: number;
      elements: Element[];
      members: MemberSummary[];
      self: UserPublic;
      serverNow: number;
    }
  | { ok: false; error: ApiErrorCode };

export type MutAck =
  | { ok: true; rev: number; element?: Element; rebased?: boolean; verdict?: WidgetVerdict }
  | { ok: false; error: ApiErrorCode };

export interface ClientToServerEvents {
  "board.join": (payload: { boardId: Id; sinceRev?: number }, ack: (res: JoinAck) => void) => void;
  "board.leave": (payload: Record<string, never>) => void;
  "element.create": (payload: { element: Element }, ack: (res: MutAck) => void) => void;
  "element.update": (
    payload: { id: Id; patch: ElementPatch; baseVersion: number },
    ack: (res: MutAck) => void,
  ) => void;
  "element.delete": (payload: { id: Id }, ack: (res: MutAck) => void) => void;
  "cursor.move": (payload: { x: number; y: number }) => void;
  "selection.set": (payload: { elementIds: Id[] }) => void;
  "widget.control": (payload: { elementId: Id; action: WidgetAction }, ack: (res: MutAck) => void) => void;
  "widget.respond": (
    payload: { elementId: Id; response: WidgetResponsePayload },
    ack: (res: MutAck) => void,
  ) => void;
}

export interface PresenceJoinPayload {
  connectionId: string;
  userId: Id;
  name: string;
  color: string;
  avatarUrl: string | null;
}

export interface PresenceCursorPayload {
  connectionId: string;
  userId: Id;
  x: number;
  y: number;
}

export interface PresenceSelectionPayload {
  connectionId: string;
  userId: Id;
  elementIds: Id[];
}

export interface ServerToClientEvents {
  "element.created": (payload: { element: Element; rev: number }) => void;
  "element.updated": (payload: { element: Element; rev: number }) => void;
  "element.deleted": (payload: { id: Id; rev: number }) => void;
  "widget.aggregate": (payload: { aggregate: WidgetAggregate }) => void;
  "presence.join": (payload: PresenceJoinPayload) => void;
  "presence.leave": (payload: { connectionId: string }) => void;
  "presence.cursor": (payload: PresenceCursorPayload) => void;
  "presence.selection": (payload: PresenceSelectionPayload) => void;
  "board.role_changed": (payload: { role: Role }) => void;
  "board.access_revoked": (payload: Record<string, never>) => void;
  "board.renamed": (payload: { title: string; rev: number }) => void;
}

export interface SocketData {
  user: UserPublic;
  boardId?: Id;
  role?: Role;
}

export interface InterServerEvents {
  ping: () => void;
}

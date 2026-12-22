import type { JoinAck, PresenceDrawEvent } from "@shared/socket";
import type { BoardBackground, Element, Id, Role, WidgetAggregate } from "@shared/types";
import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { cacheWidgetAggregate } from "@/api/widgets";
import { socket } from "@/realtime/socket";
import { useBoardStore } from "@/store/boardStore";
import { usePresenceStore } from "@/store/presenceStore";
import { useDrawingStore } from "@/store/drawingStore";
import { useUiStore } from "@/store/uiStore";

/**
 * Owns the board socket lifecycle: join on every (re)connect with the last known rev,
 * route every server event into the stores, and tear everything down on unmount.
 */
export function useBoardSocket(boardId: Id | null): void {
  const navigate = useNavigate();

  useEffect(() => {
    if (!boardId) return;

    let failedAttempts = 0;
    let disposed = false;
    const board = () => useBoardStore.getState();
    const presence = () => usePresenceStore.getState();
    const pushToast = useUiStore.getState().pushToast;

    const bail = (path: string, message: string) => {
      if (disposed) return;
      disposed = true;
      pushToast(message, "error");
      presence().reset();
      board().setConnection("offline");
      socket.disconnect();
      navigate(path, { replace: true });
    };

    const onConnect = () => {
      failedAttempts = 0;
      board().setConnection("online");
      // A reconnect starts from a fresh peer list: the server re-announces presence after join.
      presence().reset();
      useDrawingStore.getState().resetPeerPreviews();
      presence().setSelf(socket.id ?? null);
      // A rev only means something for the board that produced it; otherwise force a snapshot.
      const current = board();
      const sinceRev = current.boardId === boardId ? current.rev : 0;
      socket.emit("board.join", sinceRev > 0 ? { boardId, sinceRev } : { boardId }, (ack: JoinAck) => {
        if (disposed) return;
        if (!ack.ok) {
          if (ack.error === "unauthenticated") {
            bail("/login", "Your session expired. Sign in again.");
            return;
          }
          useBoardStore.setState({ status: "error", error: ack.error });
          return;
        }
        board().applyJoin(ack);
      });
    };

    const onDisconnect = () => {
      if (disposed) return;
      presence().setSelf(null);
      useDrawingStore.getState().resetPeerPreviews();
      board().setConnection("connecting");
    };

    const onConnectError = (err: Error) => {
      if (disposed) return;
      if (err.message === "unauthenticated") {
        bail("/login", "Your session expired. Sign in again.");
        return;
      }
      failedAttempts += 1;
      if (failedAttempts >= 3) board().setConnection("offline");
    };

    const onElementCreated = (payload: { element: Element; rev: number }) => {
      board().upsertElement(payload.element, payload.rev);
    };

    const onElementUpdated = (payload: { element: Element; rev: number }) => {
      board().upsertElement(payload.element, payload.rev);
    };

    const onElementDeleted = (payload: { id: Id; rev: number }) => {
      board().removeElement(payload.id);
      useBoardStore.setState((state) => ({ rev: Math.max(state.rev, payload.rev) }));
    };

    const onAggregate = (payload: { aggregate: WidgetAggregate }) => {
      cacheWidgetAggregate(payload.aggregate);
    };

    const onPresenceJoin = (payload: {
      connectionId: string;
      userId: Id;
      name: string;
      avatarUrl: string | null;
      color: string;
    }) => {
      presence().join(payload);
      if (payload.connectionId === socket.id) presence().setSelf(payload.connectionId);
    };

    const onPresenceLeave = (payload: { connectionId: string }) => {
      presence().leave(payload.connectionId);
      useDrawingStore.getState().setPeerPreview(payload.connectionId, null);
    };

    const onPresenceCursor = (payload: { connectionId: string; userId: Id; x: number; y: number }) => {
      presence().cursor(payload.connectionId, payload.x, payload.y);
    };

    const onPresenceSelection = (payload: { connectionId: string; userId: Id; elementIds: Id[] }) => {
      presence().selection(payload.connectionId, payload.elementIds);
    };

    const onPresenceDraw = (payload: PresenceDrawEvent) => {
      useDrawingStore.getState().setPeerPreview(payload.connectionId, payload.preview);
    };

    const onRoleChanged = (payload: { role: Role }) => {
      useBoardStore.setState({ role: payload.role });
      pushToast(`Your role on this board is now ${payload.role}.`);
    };

    const onAccessRevoked = () => {
      bail("/boards", "Your access to this board was revoked.");
    };

    const onRenamed = (payload: { title: string; rev: number }) => {
      useBoardStore.setState((state) => ({
        board: state.board ? { ...state.board, title: payload.title, rev: payload.rev } : state.board,
        rev: Math.max(state.rev, payload.rev),
      }));
    };

    const onBackground = (payload: { background?: BoardBackground; rev: number }) => {
      useBoardStore.setState((state) => ({
        board: state.board
          ? (() => {
              const next = { ...state.board, rev: payload.rev } as typeof state.board;
              if (payload.background === undefined) delete next.background;
              else next.background = payload.background;
              return next;
            })()
          : state.board,
        rev: Math.max(state.rev, payload.rev),
      }));
    };

    socket.on("connect", onConnect);
    socket.on("disconnect", onDisconnect);
    socket.on("connect_error", onConnectError);
    socket.on("element.created", onElementCreated);
    socket.on("element.updated", onElementUpdated);
    socket.on("element.deleted", onElementDeleted);
    socket.on("widget.aggregate", onAggregate);
    socket.on("presence.join", onPresenceJoin);
    socket.on("presence.leave", onPresenceLeave);
    socket.on("presence.cursor", onPresenceCursor);
    socket.on("presence.selection", onPresenceSelection);
    socket.on("presence.draw", onPresenceDraw);
    socket.on("board.role_changed", onRoleChanged);
    socket.on("board.access_revoked", onAccessRevoked);
    socket.on("board.renamed", onRenamed);
    socket.on("board.background", onBackground);

    presence().reset();
    board().setConnection("connecting");
    socket.connect();

    return () => {
      disposed = true;
      socket.off("connect", onConnect);
      socket.off("disconnect", onDisconnect);
      socket.off("connect_error", onConnectError);
      socket.off("element.created", onElementCreated);
      socket.off("element.updated", onElementUpdated);
      socket.off("element.deleted", onElementDeleted);
      socket.off("widget.aggregate", onAggregate);
      socket.off("presence.join", onPresenceJoin);
      socket.off("presence.leave", onPresenceLeave);
      socket.off("presence.cursor", onPresenceCursor);
      socket.off("presence.selection", onPresenceSelection);
      socket.off("presence.draw", onPresenceDraw);
      socket.off("board.role_changed", onRoleChanged);
      socket.off("board.access_revoked", onAccessRevoked);
      socket.off("board.renamed", onRenamed);
      socket.off("board.background", onBackground);
      socket.disconnect();
      presence().reset();
    };
  }, [boardId, navigate]);
}

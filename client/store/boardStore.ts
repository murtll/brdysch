import type { Vec2 } from "@shared/canvas";
import { applyPatch, createElement, defaultTextFontSizeForZoom, duplicateElement, isElementLocked, isElementLockedForAll, isElementPinned, nextZ, sortByZ } from "@shared/elements";
import { expandSelection, selectionGroupId } from "@shared/groups";
import { can } from "@shared/permissions";
import type { JoinAck, MutAck } from "@shared/socket";
import type { ApiErrorCode, Board, BoardBackground, Element, ElementKind, ElementPatch, Id, Role } from "@shared/types";
import { create } from "zustand";
import { createElementsBatch, getBoard, getElements, updateBoardBackground } from "@/api/boards";
import { ApiClientError, describeApiError, errorCodeOf, errorText } from "@/api/client";
import { getClipboard, setClipboard } from "@/lib/clipboard";
import { withAutoTextSize } from "@/lib/textSize";
import { emitElementCreate, emitElementDelete, emitElementUpdate } from "@/realtime/socket";
import { useAuthStore } from "@/store/authStore";
import { diffElementPatch, HistoryManager, isPatchEmpty, type HistoryEntry, type HistoryStep } from "@/store/history";
import { useUiStore } from "@/store/uiStore";
import { useUploadPlaceholderStore } from "@/store/uploadPlaceholderStore";
import { useViewportStore } from "@/store/viewportStore";

export interface BoardStore {
  boardId: Id | null;
  board: Board | null;
  role: Role | null;
  rev: number;
  elements: Record<Id, Element>;
  selectedIds: Id[];
  /** One element isolated inside its group (double-click): selection and edits apply to it alone. */
  focusedId: Id | null;
  editingId: Id | null;
  connection: "offline" | "connecting" | "online";
  status: "idle" | "loading" | "ready" | "error";
  error: ApiErrorCode | null;
  clockOffsetMs: number;
  canUndo: boolean;
  canRedo: boolean;
  serverNow(): number;
  load(boardId: Id): Promise<void>;
  /** Teacher-only canvas style change: optimistic, rolled back with a toast on failure. */
  saveBoardBackground(background: BoardBackground): Promise<void>;
  applyJoin(ack: Extract<JoinAck, { ok: true }>): void;
  upsertElement(el: Element, rev?: number): void;
  recordImportedElements(elements: readonly Element[], rev: number): void;
  removeElement(id: Id): void;
  setSelection(ids: Id[]): void;
  toggleSelection(id: Id): void;
  clearSelection(): void;
  /** Selects one group member alone so only it can be moved or edited; null is a no-op. */
  focusElement(id: Id): void;
  /** Leaves focus and selects the whole group again. */
  exitFocus(): void;
  setEditing(id: Id | null, opts?: { preserveUnwritten?: boolean }): void;
  isUnwrittenText(id: Id): boolean;
  discardUnwrittenText(id: Id): void;
  createElementAt(kind: ElementKind, world: Vec2, seed?: Partial<Element["data"]>, size?: { w?: number; h?: number }): Id;
  /** Creates an element through REST so media uploads succeed even if the socket is reconnecting. */
  createElementViaApi(kind: ElementKind, world: Vec2, seed?: Partial<Element["data"]>, size?: { w?: number; h?: number }): Promise<Id>;
  patchElement(id: Id, patch: ElementPatch, opts?: { live?: boolean }): void;
  /** Local-only geometry preview for an in-flight drag/resize; no socket traffic, no version bump. */
  previewPatches(entries: { id: Id; patch: ElementPatch }[]): void;
  /** Commits a drag/resize: emits the final patch and restores the pre-gesture geometry on rejection. */
  commitGesture(id: Id, patch: ElementPatch, before: Element): void;
  /** Commits multiple drag/resize gestures as one undoable step. */
  commitGestures(entries: { id: Id; patch: ElementPatch; before: Element }[]): void;
  /** Sends an intermediate drag/resize patch to peers without overwriting the local preview. */
  gestureUpdate(id: Id, patch: ElementPatch): void;
  deleteSelected(): void;
  duplicateSelected(): void;
  copySelected(): void;
  pasteAt(world: Vec2): void;
  bringToFront(ids: Id[]): void;
  sendToBack(ids: Id[]): void;
  /** Puts the selected top-level elements into one new group; a selection of one group ungroups it. */
  groupSelected(): void;
  ungroupSelected(): void;
  undo(): void;
  redo(): void;
  withHistoryBatch(fn: () => void): void;
  clearHistory(): void;
  setConnection(c: BoardStore["connection"]): void;
}

function withoutSelection(
  state: BoardStore,
  ids: readonly Id[],
): Pick<BoardStore, "selectedIds" | "editingId" | "focusedId"> {
  return {
    selectedIds: state.selectedIds.filter((id) => !ids.includes(id)),
    editingId: state.editingId !== null && ids.includes(state.editingId) ? null : state.editingId,
    focusedId: state.focusedId !== null && ids.includes(state.focusedId) ? null : state.focusedId,
  };
}

/** Keeps a focused element across a join when it is still live and visible to the viewer. */
function keepFocus(focusedId: Id | null, elements: Record<Id, Element>, role: Role | null): Id | null {
  if (focusedId === null) return null;
  const element = elements[focusedId];
  if (element === undefined) return null;
  return can(role, "element:lock") || !isElementLocked(element) ? focusedId : null;
}

function placedCopy(
  source: Element,
  boardId: Id,
  userId: Id,
  x: number,
  y: number,
  z: number,
  groupId?: Id,
): Element {
  const now = Date.now();
  const copy = {
    ...source,
    id: crypto.randomUUID(),
    boardId,
    createdBy: userId,
    x,
    y,
    z,
    version: 1,
    rev: 0,
    deleted: false,
    createdAt: now,
    updatedAt: now,
    data: { ...(source.data as Record<string, unknown>) },
  } as Element;
  delete (copy.data as Record<string, unknown>)["pinned"];
  if (groupId !== undefined) copy.groupId = groupId;
  else delete copy.groupId;
  return copy;
}

function copyGroupId(): Id {
  return crypto.randomUUID().replace(/-/g, "");
}

/** Maps each source group with at least two copied members to a fresh id; lone members come out ungrouped. */
function remapGroups(copied: readonly Element[]): Map<Id, Id> {
  const counts = new Map<Id, number>();
  for (const element of copied) {
    if (element.groupId !== undefined) counts.set(element.groupId, (counts.get(element.groupId) ?? 0) + 1);
  }
  const remapped = new Map<Id, Id>();
  for (const [groupId, count] of counts) {
    if (count > 1) remapped.set(groupId, copyGroupId());
  }
  return remapped;
}

// While a local drag/resize gesture or its final commit ack is in flight, server echoes for those
// ids must not snap the element back to an older intermediate position.
let gestureIds: ReadonlySet<Id> = new Set<Id>();
const pendingGestureCommits = new Map<Id, number>();
// Patches for one element are sent one at a time: the server merges asynchronously and retries
// stale CAS writes, so two in-flight text patches could otherwise land out of order. A burst of
// live keystrokes collapses into its latest state while a send is in flight.
interface PatchJob {
  patch: ElementPatch;
  live: boolean;
  /** Local state before this job; restored unless a newer optimistic state superseded it. */
  snapshot: Element;
  optimistic: Element;
}

interface PatchQueue {
  running: boolean;
  jobs: PatchJob[];
  /** Latest server-confirmed element, adopted only if local optimists did not move past it. */
  confirmed: Element | null;
  /** Last optimistic element we set locally; a mismatch means newer local edits exist. */
  optimistic: Element | null;
  ackedVersion: number | null;
}

const patchQueues = new Map<Id, PatchQueue>();
const history = new HistoryManager();
const unwrittenTextIds = new Set<Id>();

function mergePatch(base: ElementPatch, next: ElementPatch): ElementPatch {
  return {
    ...base,
    ...next,
    data: base.data === undefined && next.data === undefined ? undefined : { ...(base.data ?? {}), ...(next.data ?? {}) },
  };
}

export function setGestureIds(ids: readonly Id[]): void {
  gestureIds = new Set(ids);
}

function topLeftOf(elements: readonly Element[]): Vec2 {
  let x = Infinity;
  let y = Infinity;
  for (const element of elements) {
    x = Math.min(x, element.x);
    y = Math.min(y, element.y);
  }
  return { x, y };
}

const ACK_ERROR_TEXT: Partial<Record<ApiErrorCode, string>> = {
  unauthenticated: "Your session expired. Sign in again.",
  forbidden: "You do not have permission to do that.",
  not_found: "That element no longer exists.",
  validation_error: "That change is not valid.",
  conflict: "Someone else changed that element. Try again.",
  board_full: "This board is full.",
  internal_error: "Something went wrong. Try again.",
};

function toastRejection(error: ApiErrorCode): void {
  useUiStore.getState().pushToast(ACK_ERROR_TEXT[error] ?? "Could not save that change.", "error");
}

export const useBoardStore = create<BoardStore>((set, get) => {
  // Every accepted mutation advances the board rev; the element (when returned) is authoritative.
  const acceptAck = (ack: MutAck) => {
    if (!ack.ok) return;
    if (ack.element) get().upsertElement(ack.element, ack.rev);
    else set((state) => ({ rev: Math.max(state.rev, ack.rev) }));
  };

  const drainPatchQueue = (id: Id) => {
    const queue = patchQueues.get(id);
    if (!queue || queue.running) return;
    const job = queue.jobs.shift();
    if (job === undefined) {
      patchQueues.delete(id);
      // Adopt the server element only when the local state is still the one it confirmed;
      // otherwise newer local edits (or another queue's patch) win.
      if (queue.confirmed !== null && get().elements[id] === queue.optimistic) {
        get().upsertElement(queue.confirmed, queue.confirmed.rev);
      }
      return;
    }
    queue.running = true;
    // The server-confirmed version is the latest one we know landed; local optimistic state
    // keeps the old version because applyPatch does not bump it.
    const baseVersion = queue.ackedVersion ?? get().elements[id]?.version ?? 1;
    void emitElementUpdate(id, job.patch, baseVersion).then((ack) => {
      queue.running = false;
      if (ack.ok) {
        queue.ackedVersion = ack.element?.version ?? queue.ackedVersion;
        queue.confirmed = ack.element ?? null;
        set((now) => (ack.rev > now.rev ? { rev: ack.rev } : now));
      } else {
        restoreElement(job.snapshot, job.optimistic);
        if (queue.optimistic === job.optimistic) queue.optimistic = job.snapshot;
        if (!job.live) toastRejection(ack.error);
      }
      drainPatchQueue(id);
    });
  };

  const enqueuePatch = (id: Id, job: PatchJob) => {
    let queue = patchQueues.get(id);
    if (!queue) {
      queue = { running: false, jobs: [], confirmed: null, optimistic: null, ackedVersion: null };
      patchQueues.set(id, queue);
    }
    queue.optimistic = job.optimistic;
    const last = queue.jobs[queue.jobs.length - 1];
    if (job.live && last?.live) {
      last.patch = mergePatch(last.patch, job.patch);
      last.optimistic = job.optimistic;
    } else {
      queue.jobs.push(job);
    }
    drainPatchQueue(id);
  };

  // A rejected mutation rolled back locally must not survive as a phantom (or stay missing).
  const settle = (ack: MutAck, rollback?: () => void) => {
    if (ack.ok) {
      acceptAck(ack);
      return;
    }
    rollback?.();
    toastRejection(ack.error);
  };

  const dropElements = (ids: readonly Id[]) => {
    set((state) => {
      const present = ids.filter((id) => id in state.elements);
      if (present.length === 0) return state;
      const elements = { ...state.elements };
      for (const id of present) delete elements[id];
      return { elements, ...withoutSelection(state, present) };
    });
  };

  // Restores a pre-patch/duplicate element unless a newer payload already replaced the optimistic one.
  const restoreElement = (snapshot: Element, optimistic: Element) => {
    set((state) => {
      if (state.elements[snapshot.id] !== optimistic) return state;
      return { elements: { ...state.elements, [snapshot.id]: snapshot } };
    });
  };

  const restoreDeleted = (element: Element) => {
    set((state) => {
      if (element.id in state.elements) return state;
      return {
        elements: { ...state.elements, [element.id]: element },
        selectedIds: [...state.selectedIds, element.id],
      };
    });
  };

const discardUnwritten = (id: Id) => {
    if (!unwrittenTextIds.has(id)) return;
    unwrittenTextIds.delete(id);
    const current = get().elements[id];
    if (!current || current.kind !== "text" || current.data.text.length > 0) return;
    patchQueues.delete(id);
    history.dropElement(id);
    set((state) => {
      if (!(id in state.elements)) {
        return {
          canUndo: history.canUndo(),
          canRedo: history.canRedo(),
        };
      }
      const elements = { ...state.elements };
      delete elements[id];
      return {
        elements,
        ...withoutSelection(state, [id]),
        canUndo: history.canUndo(),
        canRedo: history.canRedo(),
      };
    });
    if (get().connection === "online" && can(get().role, "element:delete")) {
      void emitElementDelete(id).then((ack) => {
        if (ack.ok) acceptAck(ack);
      });
    }
  };

  const discardDeselectedUnwritten = () => {
    if (unwrittenTextIds.size === 0) return;
    const state = get();
    for (const id of [...unwrittenTextIds]) {
      if (!state.selectedIds.includes(id) && state.editingId !== id) {
        discardUnwritten(id);
      }
    }
  };

  const syncHistoryFlags = () => {
    const canUndo = history.canUndo();
    const canRedo = history.canRedo();
    const cur = get();
    if (cur.canUndo !== canUndo || cur.canRedo !== canRedo) {
      set({ canUndo, canRedo });
    }
  };

  const applyHistoryEntry = (entry: HistoryEntry, direction: "undo" | "redo") => {
    const state = get();
    const boardId = state.boardId;
    const userId = useAuthStore.getState().user?.id ?? null;
    if (!boardId || !userId || state.connection !== "online") return;
    const role = state.role;
    const canLock = can(role, "element:lock");
    const now = Date.now();

    const elements = { ...state.elements };
    const toDelete: Element[] = [];
    const toCreate: Element[] = [];
    const toUpdate: { id: Id; patch: ElementPatch; snapshot: Element; optimistic: Element }[] = [];
    const deletedIds = new Set<Id>();
    const affectedIds: Id[] = [];

    for (const step of entry.steps) {
      const source = direction === "undo" ? step.after : step.before;
      const target = direction === "undo" ? step.before : step.after;
      const liveId = history.resolveId(step.id);

      if (source !== null && target === null) {
        const current = elements[liveId];
        if (!current) continue;
        if (!can(role, "element:delete") || isElementPinned(current) || isElementLockedForAll(current) || (isElementLocked(current) && !canLock)) continue;
        delete elements[liveId];
        deletedIds.add(liveId);
        toDelete.push(current);
      } else if (source === null && target !== null) {
        if (!can(role, "element:create")) continue;
        const newId = crypto.randomUUID();
        history.recordAlias(liveId, newId);
        const cloned = structuredClone(target);
        const recreated = {
          ...cloned,
          id: newId,
          boardId,
          createdBy: userId,
          version: 1,
          rev: 0,
          deleted: false,
          createdAt: now,
          updatedAt: now,
          data: { ...(cloned.data as Record<string, unknown>) },
        } as Element;
        if (!canLock) {
          delete (recreated.data as Record<string, unknown>)["locked"];
          delete (recreated.data as Record<string, unknown>)["visibility"];
          delete (recreated.data as Record<string, unknown>)["pinned"];
        }
        elements[newId] = recreated;
        toCreate.push(recreated);
        affectedIds.push(newId);
      } else if (source !== null && target !== null) {
        const current = elements[liveId];
        if (!current) continue;
        if (!can(role, "element:update") || (isElementLocked(current) && !canLock)) continue;
        const patch = diffElementPatch(current, target);
        if (isElementLockedForAll(current)) {
          const keys = patch.data ? Object.keys(patch.data) : [];
          const visibilityOnly =
            canLock &&
            patch.x === undefined &&
            patch.y === undefined &&
            patch.w === undefined &&
            patch.h === undefined &&
            patch.z === undefined &&
            patch.groupId === undefined &&
            keys.length > 0 &&
            keys.every((k) => k === "visibility" || k === "locked");
          if (!visibilityOnly) continue;
        }
        if (isPatchEmpty(patch)) {
          affectedIds.push(liveId);
          continue;
        }
        const patched = applyPatch(current, patch);
        elements[liveId] = patched;
        toUpdate.push({ id: liveId, patch, snapshot: current, optimistic: patched });
        affectedIds.push(liveId);
      }
    }

    const visible = (el: Element) => canLock || !isElementLocked(el);
    const nextSelected =
      affectedIds.length > 0
        ? expandSelection(Object.values(elements), affectedIds, visible)
        : state.selectedIds.filter((id) => !deletedIds.has(id) && id in elements);

    set({
      elements,
      selectedIds: nextSelected,
      focusedId: null,
      editingId: null,
      canUndo: history.canUndo(),
      canRedo: history.canRedo(),
    });

    for (const el of toDelete) {
      void emitElementDelete(el.id).then((ack) => {
        if (ack.ok) {
          acceptAck(ack);
          return;
        }
        if (ack.error !== "not_found") {
          restoreDeleted(el);
          toastRejection(ack.error);
        }
      });
    }

    if (toCreate.length === 1) {
      const single = toCreate[0]!;
      void emitElementCreate(single).then((ack) => settle(ack, () => dropElements([single.id])));
    } else if (toCreate.length > 1) {
      for (let i = 0; i < toCreate.length; i += 100) {
        const chunk = toCreate.slice(i, i + 100);
        const chunkIds = chunk.map((el) => el.id);
        void createElementsBatch(boardId, chunk)
          .then((snapshot) => {
            for (const element of snapshot.elements) get().upsertElement(element, snapshot.rev);
          })
          .catch((err: unknown) => {
            dropElements(chunkIds);
            useUiStore.getState().pushToast(describeApiError(err), "error");
          });
      }
    }

    for (const item of toUpdate) {
      enqueuePatch(item.id, {
        patch: item.patch,
        live: false,
        snapshot: item.snapshot,
        optimistic: item.optimistic,
      });
    }
  };

  return {
    boardId: null,
    board: null,
    role: null,
    rev: 0,
    elements: {},
    selectedIds: [],
    focusedId: null,
    editingId: null,
    connection: "connecting",
    status: "idle",
    error: null,
    clockOffsetMs: 0,
    canUndo: false,
    canRedo: false,

    serverNow: () => Date.now() + get().clockOffsetMs,

    load: async (boardId) => {
      const sameBoard = get().boardId === boardId && get().status === "ready";
      if (!sameBoard) {
        pendingGestureCommits.clear();
        patchQueues.clear();
        history.clear();
        useUploadPlaceholderStore.getState().clear();
        set({
          boardId,
          board: null,
          role: null,
          rev: 0,
          elements: {},
          selectedIds: [],
          focusedId: null,
          editingId: null,
          status: "loading",
          error: null,
          canUndo: false,
          canRedo: false,
        });
      }
      try {
        const [detail, snapshot] = await Promise.all([getBoard(boardId), getElements(boardId)]);
        if (get().boardId !== boardId) return;
        const state = get();
        const elements = { ...state.elements };
        for (const element of snapshot.elements) {
          const existing = elements[element.id];
          if (!existing || element.rev >= existing.rev) elements[element.id] = element;
        }
        set({
          board: detail.board,
          role: state.role ?? detail.role,
          rev: Math.max(state.rev, snapshot.rev),
          elements,
          status: "ready",
          error: null,
        });
      } catch (err) {
        if (get().boardId !== boardId) return;
        set({ status: "error", error: errorCodeOf(err) ?? "internal_error" });
      }
    },

    saveBoardBackground: async (background) => {
      const state = get();
      const board = state.board;
      if (!board || state.connection !== "online" || !can(state.role, "board:style")) return;
      const previous = board.background;
      set({ board: { ...board, background } });
      try {
        const updated = await updateBoardBackground(board.id, background);
        set((current) => ({
          board: current.board && current.board.id === updated.id ? updated : current.board,
          rev: Math.max(current.rev, updated.rev),
        }));
      } catch (err) {
        set((current) => {
          if (!current.board || current.board.id !== board.id) return current;
          const restored = { ...current.board } as Board;
          if (previous === undefined) delete restored.background;
          else restored.background = previous;
          return { board: restored };
        });
        toastRejection(errorCodeOf(err) ?? "internal_error");
      }
    },

    applyJoin: (ack) => {
      if (ack.mode === "snapshot") {
        pendingGestureCommits.clear();
        patchQueues.clear();
        if (get().boardId !== ack.board.id) {
          history.clear();
          unwrittenTextIds.clear();
        }
      }
      const state = get();
      const elements = ack.mode === "snapshot" ? {} : { ...state.elements };
      for (const element of ack.elements) {
        if (element.deleted) delete elements[element.id];
        else elements[element.id] = element;
      }
      set({
        boardId: ack.board.id,
        board: ack.board,
        role: ack.role,
        rev: ack.rev,
        elements,
        selectedIds: state.selectedIds.filter((id) => {
          const element = elements[id];
          return element !== undefined && (can(ack.role, "element:lock") || !isElementLocked(element));
        }),
        focusedId: keepFocus(state.focusedId, elements, ack.role),
        editingId: state.editingId !== null && state.editingId in elements ? state.editingId : null,
        status: "ready",
        error: null,
        clockOffsetMs: ack.serverNow - Date.now(),
      });
    },

    upsertElement: (element, rev) => {
      set((state) => {
        // An echo of our own in-flight drag/resize or a throttled intermediate update arriving before
        // the final commit ack: skip overwriting local geometry so the element never snaps backwards.
        if ((gestureIds.has(element.id) || (pendingGestureCommits.get(element.id) ?? 0) > 0) && !element.deleted) {
          return state;
        }
        if (patchQueues.has(element.id) && !element.deleted) {
          const nextRev = rev === undefined ? state.rev : Math.max(state.rev, rev);
          return nextRev === state.rev ? state : { rev: nextRev };
        }
        const existing = state.elements[element.id];
        const nextRev = rev === undefined ? state.rev : Math.max(state.rev, rev);
        if (existing && element.rev < existing.rev) {
          return nextRev === state.rev ? state : { rev: nextRev };
        }
        const elements = { ...state.elements };
        if (element.deleted) {
          unwrittenTextIds.delete(element.id);
          delete elements[element.id];
          return { elements, rev: nextRev, ...withoutSelection(state, [element.id]) };
        }
        if (element.kind === "text" && element.data.text.length > 0) unwrittenTextIds.delete(element.id);
        elements[element.id] = element;
        if (isElementLocked(element) && !can(state.role, "element:lock")) {
          return { elements, rev: nextRev, ...withoutSelection(state, [element.id]) };
        }
        return { elements, rev: nextRev };
      });
    },

    recordImportedElements: (imported, rev) => {
      if (imported.length === 0) return;
      history.record(imported.map((element) => ({ id: element.id, before: null, after: element })));
      set((state) => {
        const elements = { ...state.elements };
        for (const element of imported) elements[element.id] = element;
        return {
          elements,
          rev: Math.max(state.rev, rev),
          canUndo: history.canUndo(),
          canRedo: history.canRedo(),
        };
      });
    },

    removeElement: (id) => {
      unwrittenTextIds.delete(id);
      patchQueues.delete(id);
      set((state) => {
        if (!(id in state.elements)) return state;
        const elements = { ...state.elements };
        delete elements[id];
        return { elements, ...withoutSelection(state, [id]) };
      });
    },

    setSelection: (ids) => {
      history.seal();
      set((state) => {
        // Re-selecting the focused element alone (e.g. the editor re-selecting before delete) keeps it isolated.
        if (state.focusedId !== null && ids.length === 1 && ids[0] === state.focusedId) {
          return { selectedIds: [state.focusedId] };
        }
        return {
          selectedIds: expandSelection(
            Object.values(state.elements),
            ids,
            (element) => can(state.role, "element:lock") || !isElementLocked(element),
          ),
          focusedId: null,
          canUndo: history.canUndo(),
          canRedo: history.canRedo(),
        };
      });
      discardDeselectedUnwritten();
    },

    toggleSelection: (id) => {
      set((state) => {
        const target = state.elements[id];
        if (target === undefined) return state;
        const elements = Object.values(state.elements).filter(
          (element) => can(state.role, "element:lock") || !isElementLocked(element),
        );
        const dropped = new Set<Id>([id]);
        // Shift-clicking inside a focused group toggles only the element itself.
        if (target.groupId !== undefined && state.focusedId === null) {
          for (const element of elements) {
            if (element.groupId === target.groupId) dropped.add(element.id);
          }
        }
        if (state.focusedId !== null) {
          const nextIds = state.selectedIds.includes(id)
            ? state.selectedIds.filter((existing) => existing !== id)
            : [...state.selectedIds, id];
          return { selectedIds: nextIds, focusedId: null };
        }
        if (state.selectedIds.includes(id)) {
          return { selectedIds: state.selectedIds.filter((existing) => !dropped.has(existing)), focusedId: null };
        }
        const next = [...state.selectedIds];
        const selected = new Set(next);
        for (const member of dropped) {
          if (!selected.has(member)) {
            next.push(member);
            selected.add(member);
          }
        }
        return { selectedIds: next, focusedId: null };
      });
      discardDeselectedUnwritten();
    },

    clearSelection: () => {
      history.seal();
      set({
        selectedIds: [],
        focusedId: null,
        editingId: null,
        canUndo: history.canUndo(),
        canRedo: history.canRedo(),
      });
      discardDeselectedUnwritten();
    },

    focusElement: (id) =>
      set((state) => {
        if (!(id in state.elements)) return state;
        return { focusedId: id, selectedIds: [id] };
      }),

    exitFocus: () =>
      set((state) => {
        const id = state.focusedId;
        if (id === null) return state;
        const element = state.elements[id];
        if (element === undefined) return { focusedId: null };
        return {
          focusedId: null,
          selectedIds: expandSelection(
            Object.values(state.elements),
            [id],
            (item) => can(state.role, "element:lock") || !isElementLocked(item),
          ),
        };
      }),

    setEditing: (id, opts) => {
      const prevId = get().editingId;
      if (id === null) history.seal();
      set({ editingId: id, canUndo: history.canUndo(), canRedo: history.canRedo() });
      if (prevId !== null && prevId !== id && !opts?.preserveUnwritten && unwrittenTextIds.has(prevId)) {
        discardUnwritten(prevId);
      }
    },

    isUnwrittenText: (id) => unwrittenTextIds.has(id),

    discardUnwrittenText: (id) => discardUnwritten(id),

    createElementAt: (kind, world, seed, size) => {
      const state = get();
      const boardId = state.boardId;
      const userId = useAuthStore.getState().user?.id ?? null;
      if (!boardId || !userId) return "";
      if (state.connection !== "online" || !can(state.role, "element:create")) return "";

      const seedData = seed ? { ...(seed as Record<string, unknown>) } : {};
      if (kind === "text" && seedData["fontSize"] === undefined) {
        seedData["fontSize"] = defaultTextFontSizeForZoom(useViewportStore.getState().k);
      }
      const element = createElement(kind, {
        id: crypto.randomUUID(),
        boardId,
        createdBy: userId,
        x: world.x,
        y: world.y,
        w: size?.w,
        h: size?.h,
        z: nextZ(Object.values(state.elements)),
        data: Object.keys(seedData).length > 0 ? seedData : undefined,
      });
      if (element.kind === "text" && element.data.text.length === 0) {
        unwrittenTextIds.add(element.id);
      }
      history.record([{ id: element.id, before: null, after: element }]);
      set({
        elements: { ...state.elements, [element.id]: element },
        canUndo: history.canUndo(),
        canRedo: history.canRedo(),
      });
      void emitElementCreate(element).then((ack) => settle(ack, () => dropElements([element.id])));
      return element.id;
    },

    createElementViaApi: async (kind, world, seed, size) => {
      const state = get();
      const boardId = state.boardId;
      const userId = useAuthStore.getState().user?.id ?? null;
      if (!boardId || !userId) throw new Error("Board is not ready.");
      if (!can(state.role, "element:create")) {
        throw new ApiClientError(403, "forbidden", errorText("forbidden"));
      }

      const element = createElement(kind, {
        id: crypto.randomUUID(),
        boardId,
        createdBy: userId,
        x: world.x,
        y: world.y,
        w: size?.w,
        h: size?.h,
        z: nextZ(Object.values(state.elements)),
        data: seed ? { ...(seed as Record<string, unknown>) } : undefined,
      });
      const snapshot = await createElementsBatch(boardId, [element]);
      const created = snapshot.elements[0] ?? element;
      history.record([{ id: created.id, before: null, after: created }]);
      get().upsertElement(created, snapshot.rev);
      syncHistoryFlags();
      return created.id;
    },

    patchElement: (id, patch, opts) => {
      const state = get();
      const current = state.elements[id];
      if (!current) return;
      if (state.connection !== "online" || !can(state.role, "element:update")) return;

      const sized = withAutoTextSize(current, patch);
      const patched = applyPatch(current, sized);
      if (patched.kind === "text" && patched.data.text.length > 0) {
        unwrittenTextIds.delete(id);
      }
      history.record(
        [{ id, before: current, after: patched }],
        opts?.live === true ? `live:${id}` : undefined,
      );
      set({
        elements: { ...state.elements, [id]: patched },
        canUndo: history.canUndo(),
        canRedo: history.canRedo(),
      });
      // Every patch goes through the per-element queue: a live keystroke and the final blur
      // commit must reach the server in the order they were made.
      enqueuePatch(id, { patch: sized, live: opts?.live === true, snapshot: current, optimistic: patched });
    },

    previewPatches: (entries) => {
      if (entries.length === 0) return;
      set((state) => {
        const elements = { ...state.elements };
        let changed = false;
        for (const entry of entries) {
          const current = elements[entry.id];
          if (!current) continue;
          elements[entry.id] = applyPatch(current, entry.patch);
          changed = true;
        }
        return changed ? { elements } : state;
      });
    },

    gestureUpdate: (id, patch) => {
      const state = get();
      const current = state.elements[id];
      if (!current) return;
      if (state.connection !== "online" || !can(state.role, "element:update")) return;
      void emitElementUpdate(id, patch, current.version).then((ack) => {
        if (!ack.ok) return;
        set((now) => (ack.rev > now.rev ? { rev: ack.rev } : now));
      });
    },

    commitGesture: (id, patch, before) => {
      get().commitGestures([{ id, patch, before }]);
    },

    commitGestures: (entries) => {
      const state = get();
      if (entries.length === 0 || state.connection !== "online" || !can(state.role, "element:update")) return;
      const elements = { ...state.elements };
      const steps: HistoryStep[] = [];
      const toSend: { id: Id; patch: ElementPatch; before: Element; baseVersion: number; patched: Element }[] = [];

      for (const entry of entries) {
        const current = elements[entry.id];
        if (!current) continue;
        const patched = applyPatch(current, entry.patch);
        elements[entry.id] = patched;
        pendingGestureCommits.set(entry.id, (pendingGestureCommits.get(entry.id) ?? 0) + 1);
        steps.push({ id: entry.id, before: entry.before, after: patched });
        toSend.push({ id: entry.id, patch: entry.patch, before: entry.before, baseVersion: current.version, patched });
      }
      if (toSend.length === 0) return;

      history.record(steps);
      set({ elements, canUndo: history.canUndo(), canRedo: history.canRedo() });

      for (const item of toSend) {
        void emitElementUpdate(item.id, item.patch, item.baseVersion).then((ack) => {
          const remaining = (pendingGestureCommits.get(item.id) ?? 1) - 1;
          if (remaining <= 0) pendingGestureCommits.delete(item.id);
          else pendingGestureCommits.set(item.id, remaining);
          if (ack.ok) {
            if (remaining <= 0 && !gestureIds.has(item.id)) {
              acceptAck(ack);
            } else {
              set((now) => (ack.rev > now.rev ? { rev: ack.rev } : now));
            }
            return;
          }
          toastRejection(ack.error);
          set((now) => {
            const latest = now.elements[item.id];
            if (!latest || latest !== item.patched) return now;
            // Restore only the gesture's geometry; concurrent edits to other fields survive.
            const restored = applyPatch(latest, {
              x: item.before.x,
              y: item.before.y,
              w: item.before.w,
              h: item.before.h,
              ...(item.before.kind === "arrow" || item.before.kind === "freehand"
                ? { data: { points: item.before.data.points } }
                : {}),
              ...(item.before.kind === "text"
                ? { data: { nowrap: (item.before.data as { nowrap?: boolean }).nowrap } }
                : {}),
            } as ElementPatch);
            return { elements: { ...now.elements, [item.id]: restored } };
          });
        });
      }
    },

    deleteSelected: () => {
      const state = get();
      const ids = state.selectedIds;
      if (ids.length === 0) return;
      if (state.connection !== "online" || !can(state.role, "element:delete")) return;

      const canLock = can(state.role, "element:lock");
      const elements = { ...state.elements };
      const removed: Element[] = [];
      const keptIds: Id[] = [];
      for (const id of ids) {
        const element = elements[id];
        if (!element) continue;
        if (isElementPinned(element) || isElementLockedForAll(element) || (isElementLocked(element) && !canLock)) {
          keptIds.push(id);
          continue;
        }
        unwrittenTextIds.delete(id);
        removed.push(element);
        delete elements[id];
      }
      if (removed.length === 0) return;
      history.record(removed.map((element) => ({ id: element.id, before: element, after: null })));
      set({
        elements,
        selectedIds: keptIds,
        focusedId: keptIds.includes(state.focusedId ?? "") ? state.focusedId : null,
        editingId: keptIds.includes(state.editingId ?? "") ? state.editingId : null,
        canUndo: history.canUndo(),
        canRedo: history.canRedo(),
      });
      for (const element of removed) {
        void emitElementDelete(element.id).then((ack) => settle(ack, () => restoreDeleted(element)));
      }
    },

    duplicateSelected: () => {
      const state = get();
      const user = useAuthStore.getState().user;
      if (!state.boardId || !user || state.selectedIds.length === 0) return;
      if (state.connection !== "online" || !can(state.role, "element:create")) return;

      let z = nextZ(Object.values(state.elements));
      const canLock = can(state.role, "element:lock");
      const selected = selectSelectedElements(state).filter(
        (element) => !isElementLockedForAll(element) && (!isElementLocked(element) || canLock),
      );
      if (selected.length === 0) return;
      const groupIds = remapGroups(selected);
      const copies = sortByZ(selected).map((element) => {
        const copy = duplicateElement(element, { id: crypto.randomUUID(), createdBy: user.id, z: z++ });
        delete (copy.data as Record<string, unknown>)["pinned"];
        const groupId = groupIds.get(element.groupId ?? "");
        if (groupId === undefined) {
          delete copy.groupId;
          return copy;
        }
        return { ...copy, groupId };
      });
      const elements = { ...state.elements };
      for (const copy of copies) elements[copy.id] = copy;
      history.record(copies.map((copy) => ({ id: copy.id, before: null, after: copy })));
      set({
        elements,
        selectedIds: copies.map((copy) => copy.id),
        focusedId: null,
        canUndo: history.canUndo(),
        canRedo: history.canRedo(),
      });
      for (const copy of copies) {
        void emitElementCreate(copy).then((ack) => settle(ack, () => dropElements([copy.id])));
      }
    },

    copySelected: () => {
      const state = get();
      const canLock = can(state.role, "element:lock");
      const selected = selectSelectedElements(state).filter(
        (element) => !isElementLockedForAll(element) && (!isElementLocked(element) || canLock),
      );
      if (selected.length > 0) setClipboard(selected);
    },

    pasteAt: (world) => {
      const state = get();
      const boardId = state.boardId;
      const user = useAuthStore.getState().user;
      const source = getClipboard();
      if (!boardId || !user || source.length === 0) return;
      if (state.connection !== "online" || !can(state.role, "element:create")) return;

      const origin = topLeftOf(source);
      let z = nextZ(Object.values(state.elements));
      const groupIds = remapGroups(source);
      const placed = source.map((element) =>
        placedCopy(
          element,
          boardId,
          user.id,
          element.x - origin.x + world.x,
          element.y - origin.y + world.y,
          z++,
          groupIds.get(element.groupId ?? ""),
        ),
      );
      const ids = placed.map((element) => element.id);
      const elements = { ...state.elements };
      for (const element of placed) elements[element.id] = element;
      history.record(placed.map((element) => ({ id: element.id, before: null, after: element })));
      set({
        elements,
        selectedIds: ids,
        focusedId: null,
        canUndo: history.canUndo(),
        canRedo: history.canRedo(),
      });

      if (placed.length === 1) {
        const single = placed[0];
        if (!single) return;
        void emitElementCreate(single).then((ack) => settle(ack, () => dropElements([single.id])));
        return;
      }
      // Many elements: one batch request; the response is authoritative for the whole set.
      void createElementsBatch(boardId, placed)
        .then((snapshot) => {
          for (const element of snapshot.elements) get().upsertElement(element, snapshot.rev);
          set((current) => ({ selectedIds: ids.filter((id) => id in current.elements), focusedId: null }));
        })
        .catch((err: unknown) => {
          dropElements(ids);
          useUiStore.getState().pushToast(describeApiError(err), "error");
        });
    },

    bringToFront: (ids) => {
      const state = get();
      const canLock = can(state.role, "element:lock");
      const selected = ids
        .map((id) => state.elements[id])
        .filter((element): element is Element => element !== undefined && !isElementLockedForAll(element) && (!isElementLocked(element) || canLock));
      if (selected.length === 0) return;
      let z = nextZ(Object.values(state.elements));
      get().withHistoryBatch(() => {
        for (const element of sortByZ(selected)) get().patchElement(element.id, { z: z++ });
      });
    },

    sendToBack: (ids) => {
      const state = get();
      const canLock = can(state.role, "element:lock");
      const selected = ids
        .map((id) => state.elements[id])
        .filter((element): element is Element => element !== undefined && !isElementLockedForAll(element) && (!isElementLocked(element) || canLock));
      if (selected.length === 0) return;
      let z = Math.min(...Object.values(state.elements).map((element) => element.z)) - 1;
      get().withHistoryBatch(() => {
        for (const element of sortByZ(selected).reverse()) get().patchElement(element.id, { z: z-- });
      });
    },

    groupSelected: () => {
      const state = get();
      if (state.connection !== "online" || !can(state.role, "element:update")) return;
      const selected = selectSelectedElements(state);
      if (selected.length < 2) return;
      const groupId = copyGroupId();
      // Selected members of another group are pulled into the new group; their old group keeps the rest.
      get().withHistoryBatch(() => {
        for (const element of selected) get().patchElement(element.id, { groupId });
      });
    },

    ungroupSelected: () => {
      const state = get();
      if (state.connection !== "online" || !can(state.role, "element:update")) return;
      const selected = selectSelectedElements(state);
      const lone = selected.length === 1 ? selected[0]?.groupId : undefined;
      const groupId = selectionGroupId(selected) ?? lone ?? null;
      if (groupId === null) return;
      const members = Object.values(state.elements).filter((element) => element.groupId === groupId);
      if (state.focusedId !== null && members.some((element) => element.id === state.focusedId)) {
        set({ focusedId: null });
      }
      get().withHistoryBatch(() => {
        for (const element of members) get().patchElement(element.id, { groupId: null });
      });
    },

    undo: () => {
      const state = get();
      if (state.connection !== "online") return;
      const entry = history.popUndo();
      if (!entry) {
        syncHistoryFlags();
        return;
      }
      applyHistoryEntry(entry, "undo");
    },

    redo: () => {
      const state = get();
      if (state.connection !== "online") return;
      const entry = history.popRedo();
      if (!entry) {
        syncHistoryFlags();
        return;
      }
      applyHistoryEntry(entry, "redo");
    },

    withHistoryBatch: (fn) => {
      history.beginBatch();
      try {
        fn();
      } finally {
        history.endBatch();
        syncHistoryFlags();
      }
    },

    clearHistory: () => {
      history.clear();
      unwrittenTextIds.clear();
      syncHistoryFlags();
    },

    setConnection: (connection) => set({ connection }),
  };
});

// Selectors cache their result so `useStore(selectSortedElements)` returns a stable reference.
let sortedCacheKey: Record<Id, Element> | null = null;
let sortedCache: Element[] = [];

export function selectSortedElements(state: BoardStore): Element[] {
  if (sortedCacheKey !== state.elements) {
    sortedCacheKey = state.elements;
    sortedCache = sortByZ(Object.values(state.elements));
  }
  return sortedCache;
}

let selectedCacheKey: Record<Id, Element> | null = null;
let selectedCacheIds: Id[] | null = null;
let selectedCache: Element[] = [];

export function selectSelectedElements(state: BoardStore): Element[] {
  if (selectedCacheKey !== state.elements || selectedCacheIds !== state.selectedIds) {
    selectedCacheKey = state.elements;
    selectedCacheIds = state.selectedIds;
    selectedCache = state.selectedIds.flatMap((id) => {
      const element = state.elements[id];
      return element ? [element] : [];
    });
  }
  return selectedCache;
}

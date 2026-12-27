import type { Board, StickyElement, TextElement, UserPublic } from "@shared/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/realtime/socket", () => ({
  socket: { connected: true },
  emitElementCreate: vi.fn(async () => ({ ok: true, rev: 1 })),
  emitElementUpdate: vi.fn(async () => ({ ok: true, rev: 1 })),
  emitElementDelete: vi.fn(async () => ({ ok: true, rev: 1 })),
  emitWidgetControl: vi.fn(async () => ({ ok: true, rev: 1 })),
  emitWidgetRespond: vi.fn(async () => ({ ok: true, rev: 1 })),
  emitCursorMove: vi.fn(),
  emitSelectionSet: vi.fn(),
}));

vi.mock("@/api/boards", () => ({
  getBoard: vi.fn(),
  getElements: vi.fn(),
  createElementsBatch: vi.fn(),
}));

import { createElementsBatch } from "@/api/boards";
import { emitElementCreate, emitElementDelete, emitElementUpdate } from "@/realtime/socket";
import { useAuthStore } from "@/store/authStore";
import { setGestureIds, useBoardStore } from "@/store/boardStore";
import { useUiStore } from "@/store/uiStore";
import { useViewportStore } from "@/store/viewportStore";

const BOARD: Board = {
  id: "b1",
  title: "Present Simple",
  ownerId: "u1",
  rev: 1,
  createdAt: 1,
  updatedAt: 1,
};

const SELF: UserPublic = { id: "u1", email: "teacher@example.com", name: "Ms. Rivera", avatarUrl: null, sidebarPosition: "left", theme: "light", createdAt: 1 };

/** Replaces the toast action so rejections are observable without a DOM. */
function collectToasts(): string[] {
  const messages: string[] = [];
  useUiStore.setState({
    toasts: [],
    pushToast: (message) => {
      messages.push(message);
    },
  });
  return messages;
}

async function flushAcks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

function sticky(over: Partial<StickyElement> = {}): StickyElement {
  return {
    id: "e1",
    boardId: "b1",
    kind: "sticky",
    x: 0,
    y: 0,
    w: 200,
    h: 200,
    z: 1,
    createdBy: "u1",
    version: 1,
    rev: 1,
    deleted: false,
    createdAt: 1,
    updatedAt: 1,
    data: { text: "", color: "yellow" },
    ...over,
  };
}

function textElement(over: Partial<TextElement> = {}): TextElement {
  return {
    id: "t1",
    boardId: "b1",
    kind: "text",
    x: 0,
    y: 0,
    w: 200,
    h: 48,
    z: 1,
    createdBy: "u1",
    version: 1,
    rev: 1,
    deleted: false,
    createdAt: 1,
    updatedAt: 1,
    data: { text: "", fontSize: 24, align: "left", color: "#111827", marks: [] },
    ...over,
  };
}

function resetStore(): void {
  useAuthStore.setState({ user: SELF, status: "authenticated" });
  useBoardStore.getState().clearHistory();
  useBoardStore.setState({
    boardId: "b1",
    board: BOARD,
    role: "student",
    rev: 0,
    elements: {},
    selectedIds: [],
    focusedId: null,
    editingId: null,
    connection: "online",
    status: "ready",
    error: null,
    clockOffsetMs: 0,
  });
}

describe("boardStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(createElementsBatch).mockResolvedValue({ rev: 9, elements: [] });
    resetStore();
  });

  it("removes an element when a tombstone arrives", () => {
    const element = sticky({ id: "e1", rev: 2 });
    useBoardStore.getState().upsertElement(element, 2);
    expect(useBoardStore.getState().elements["e1"]).toBeDefined();

    useBoardStore.getState().upsertElement({ ...element, deleted: true, rev: 3 }, 3);
    expect(useBoardStore.getState().elements["e1"]).toBeUndefined();
    expect(useBoardStore.getState().rev).toBe(3);
  });

  it("ignores a lower-rev payload for an element already at a higher rev", () => {
    useBoardStore.getState().upsertElement(sticky({ id: "e1", rev: 5, x: 10 }), 5);
    useBoardStore.getState().upsertElement(sticky({ id: "e1", rev: 4, x: 999 }), 4);

    expect(useBoardStore.getState().elements["e1"]?.x).toBe(10);
    expect(useBoardStore.getState().rev).toBe(5);
  });

  it("advances rev to the join ack value and applies delta elements", () => {
    // Freeze the clock: applyJoin and the assertion both read Date.now(), and a millisecond
    // boundary between them used to make this test flaky.
    const now = vi.spyOn(Date, "now").mockReturnValue(5_000);
    try {
      useBoardStore.getState().applyJoin({
        ok: true,
        mode: "delta",
        board: BOARD,
        role: "student",
        rev: 7,
        elements: [sticky({ id: "e2", rev: 7, x: 64 })],
        members: [],
        self: SELF,
        serverNow: 1_000,
      });

      const state = useBoardStore.getState();
      expect(state.rev).toBe(7);
      expect(state.elements["e2"]?.x).toBe(64);
      expect(state.clockOffsetMs).toBe(1_000 - 5_000);
    } finally {
      now.mockRestore();
    }
  });

  it("deleteSelected clears the selection and tombstones every selected element", () => {
    useBoardStore.setState({
      elements: { e1: sticky({ id: "e1" }), e2: sticky({ id: "e2", x: 240 }) },
      selectedIds: ["e1", "e2"],
    });

    useBoardStore.getState().deleteSelected();

    const state = useBoardStore.getState();
    expect(state.selectedIds).toEqual([]);
    expect(Object.keys(state.elements)).toEqual([]);
    expect(vi.mocked(emitElementDelete)).toHaveBeenCalledTimes(2);
  });

  it("pasteAt places the clipboard relative to the cursor and keeps the layout", () => {
    useBoardStore.setState({
      elements: {
        e1: sticky({ id: "e1", x: 0, y: 0 }),
        e2: sticky({ id: "e2", x: 100, y: 50 }),
      },
      selectedIds: ["e1", "e2"],
    });

    useBoardStore.getState().copySelected();
    useBoardStore.getState().pasteAt({ x: 1000, y: 500 });

    expect(vi.mocked(createElementsBatch)).toHaveBeenCalledTimes(1);
    const [boardId, pasted] = vi.mocked(createElementsBatch).mock.calls[0]!;
    expect(boardId).toBe("b1");
    expect(pasted).toHaveLength(2);
    expect(pasted.map((element) => [element.x, element.y])).toEqual([
      [1000, 500],
      [1100, 550],
    ]);
    expect(pasted[0]?.id).not.toBe("e1");
    expect(pasted[0]?.boardId).toBe("b1");
    expect(pasted[0]?.rev).toBe(0);
  });

  it("applies a z patch optimistically and advances rev from the ack", async () => {
    useBoardStore.setState({ rev: 0, elements: { e1: sticky({ id: "e1", z: 3 }) }, selectedIds: ["e1"] });

    useBoardStore.getState().patchElement("e1", { z: 9, x: 48 });

    expect(useBoardStore.getState().elements["e1"]?.z).toBe(9);
    expect(useBoardStore.getState().elements["e1"]?.x).toBe(48);

    await flushAcks();
    expect(useBoardStore.getState().rev).toBe(1);
  });

  it("shows a multi-element paste immediately and adopts the batch response", async () => {
    useBoardStore.setState({
      elements: {
        e1: sticky({ id: "e1", x: 0, y: 0 }),
        e2: sticky({ id: "e2", x: 100, y: 50 }),
      },
      selectedIds: ["e1", "e2"],
    });
    vi.mocked(createElementsBatch).mockImplementation(async (_boardId, elements) => ({
      rev: 9,
      elements: elements.map((element) => ({ ...element, rev: 9 }) as StickyElement),
    }));

    useBoardStore.getState().copySelected();
    useBoardStore.getState().pasteAt({ x: 1000, y: 500 });

    const pastedIds = useBoardStore.getState().selectedIds;
    expect(pastedIds).toHaveLength(2);
    const local = useBoardStore.getState().elements;
    for (const id of pastedIds) expect(local[id]).toBeDefined();
    expect(pastedIds).not.toContain("e1");

    await flushAcks();

    const state = useBoardStore.getState();
    expect(state.rev).toBe(9);
    expect(state.selectedIds).toEqual(pastedIds);
    for (const id of pastedIds) expect(state.elements[id]?.rev).toBe(9);
  });

  it("drops a batch paste when the request fails", async () => {
    const toasts = collectToasts();
    useBoardStore.setState({
      elements: {
        e1: sticky({ id: "e1", x: 0, y: 0 }),
        e2: sticky({ id: "e2", x: 100, y: 50 }),
      },
      selectedIds: ["e1", "e2"],
    });
    vi.mocked(createElementsBatch).mockRejectedValueOnce(new Error("Board is full"));

    useBoardStore.getState().copySelected();
    useBoardStore.getState().pasteAt({ x: 1000, y: 500 });
    expect(useBoardStore.getState().selectedIds).toHaveLength(2);

    await flushAcks();

    const state = useBoardStore.getState();
    expect(Object.keys(state.elements).sort()).toEqual(["e1", "e2"]);
    expect(state.selectedIds).toEqual([]);
    expect(toasts).toEqual(["Board is full"]);
  });

  it("rolls an optimistic patch back and toasts when the server rejects it", async () => {
    const toasts = collectToasts();
    vi.mocked(emitElementUpdate).mockResolvedValueOnce({ ok: false, error: "board_full" });
    useBoardStore.setState({ elements: { e1: sticky({ id: "e1", x: 10 }) }, selectedIds: ["e1"] });

    useBoardStore.getState().patchElement("e1", { x: 500 });
    expect(useBoardStore.getState().elements["e1"]?.x).toBe(500);

    await flushAcks();

    expect(useBoardStore.getState().elements["e1"]?.x).toBe(10);
    expect(toasts).toEqual(["This board is full."]);
  });

  it("previews a gesture locally without emitting, then commits and restores on rejection", async () => {
    const toasts = collectToasts();
    const before = sticky({ id: "e1", x: 10, y: 20, version: 1 });
    useBoardStore.setState({ elements: { e1: before }, selectedIds: ["e1"] });

    useBoardStore.getState().previewPatches([{ id: "e1", patch: { x: 42 } }]);
    expect(useBoardStore.getState().elements["e1"]?.x).toBe(42);
    expect(vi.mocked(emitElementUpdate)).not.toHaveBeenCalled();

    vi.mocked(emitElementUpdate).mockResolvedValueOnce({ ok: false, error: "conflict" });
    useBoardStore.getState().commitGesture("e1", { x: 42 }, before);
    expect(vi.mocked(emitElementUpdate)).toHaveBeenCalledWith("e1", { x: 42 }, 1);

    await flushAcks();
    expect(useBoardStore.getState().elements["e1"]?.x).toBe(10);
    expect(toasts).toEqual(["Someone else changed that element. Try again."]);
  });

  it("keeps the local preview when a gesture patch is echoed back from the server", () => {
    const element = sticky({ id: "e1", x: 10, rev: 1 });
    useBoardStore.setState({ elements: { e1: element } });
    setGestureIds(["e1"]);
    useBoardStore.getState().previewPatches([{ id: "e1", patch: { x: 80 } }]);

    // While the gesture is active, an in-flight echo with an older x must not snap the element back.
    useBoardStore.getState().upsertElement(sticky({ id: "e1", x: 40, rev: 2 }), 2);
    expect(useBoardStore.getState().elements["e1"]?.x).toBe(80);
    expect(useBoardStore.getState().elements["e1"]?.rev).toBe(1);

    setGestureIds([]);
    useBoardStore.getState().upsertElement(sticky({ id: "e1", x: 40, rev: 2 }), 2);
    expect(useBoardStore.getState().elements["e1"]?.x).toBe(40);
  });

  it("re-inserts elements when a delete is rejected", async () => {
    const toasts = collectToasts();
    vi.mocked(emitElementDelete).mockResolvedValueOnce({ ok: false, error: "not_found" });
    useBoardStore.setState({ elements: { e1: sticky({ id: "e1" }) }, selectedIds: ["e1"] });

    useBoardStore.getState().deleteSelected();
    expect(useBoardStore.getState().elements["e1"]).toBeUndefined();

    await flushAcks();

    expect(useBoardStore.getState().elements["e1"]?.id).toBe("e1");
    expect(useBoardStore.getState().selectedIds).toEqual(["e1"]);
    expect(toasts).toEqual(["That element no longer exists."]);
  });

  it("accepts an explicit size when creating an element", () => {
    const id = useBoardStore.getState().createElementAt("shape", { x: 40, y: 80 }, { shape: "ellipse" }, { w: 240, h: 120 });
    const created = useBoardStore.getState().elements[id];
    expect(created?.x).toBe(40);
    expect(created?.y).toBe(80);
    expect(created?.w).toBe(240);
    expect(created?.h).toBe(120);
  });

  it("selects the whole group when one member is selected or toggled", () => {
    useBoardStore.setState({
      elements: {
        a: sticky({ id: "a", groupId: "g1" }),
        b: sticky({ id: "b", groupId: "g1" }),
        c: sticky({ id: "c" }),
      },
      selectedIds: [],
    });

    useBoardStore.getState().setSelection(["a"]);
    expect(useBoardStore.getState().selectedIds.sort()).toEqual(["a", "b"]);

    useBoardStore.getState().clearSelection();
    useBoardStore.getState().toggleSelection("a");
    expect(useBoardStore.getState().selectedIds.sort()).toEqual(["a", "b"]);

    // Toggling any selected member removes the whole group.
    useBoardStore.getState().toggleSelection("b");
    expect(useBoardStore.getState().selectedIds).toEqual([]);
  });

  it("groups the selection under one new id and ungroups every member", () => {
    useBoardStore.setState({
      elements: { a: sticky({ id: "a" }), b: sticky({ id: "b", x: 240 }) },
      selectedIds: ["a", "b"],
    });

    useBoardStore.getState().groupSelected();
    const groupId = useBoardStore.getState().elements["a"]?.groupId;
    expect(groupId).toBeTruthy();
    expect(useBoardStore.getState().elements["b"]?.groupId).toBe(groupId);
    expect(vi.mocked(emitElementUpdate)).toHaveBeenCalledWith("a", { groupId }, 1);
    expect(vi.mocked(emitElementUpdate)).toHaveBeenCalledWith("b", { groupId }, 1);

    useBoardStore.getState().ungroupSelected();
    expect(useBoardStore.getState().elements["a"]?.groupId).toBeUndefined();
    expect(useBoardStore.getState().elements["b"]?.groupId).toBeUndefined();
  });

  it("does not group a single element", () => {
    useBoardStore.setState({ elements: { a: sticky({ id: "a" }) }, selectedIds: ["a"] });
    useBoardStore.getState().groupSelected();
    expect(vi.mocked(emitElementUpdate)).not.toHaveBeenCalled();
    expect(useBoardStore.getState().elements["a"]?.groupId).toBeUndefined();
  });

  it("keeps copied groups together under a fresh id and leaves lone members ungrouped", () => {
    useBoardStore.setState({
      elements: {
        a: sticky({ id: "a", groupId: "g1" }),
        b: sticky({ id: "b", x: 240, groupId: "g1" }),
        c: sticky({ id: "c", x: 480, groupId: "g2" }),
      },
      selectedIds: ["a", "b", "c"],
    });

    useBoardStore.getState().duplicateSelected();
    const created = vi
      .mocked(emitElementCreate)
      .mock.calls.map(([element]) => element)
      .filter((element) => element.id !== "a" && element.id !== "b" && element.id !== "c");
    const grouped = created.filter((element) => element.groupId !== undefined);
    expect(grouped).toHaveLength(2);
    expect(new Set(grouped.map((element) => element.groupId)).size).toBe(1);
    expect(grouped[0]?.groupId).not.toBe("g1");
    expect(created.filter((element) => element.groupId === undefined)).toHaveLength(1);
  });

  it("drops a locked element from a student's selection when it arrives", () => {
    useBoardStore.setState({
      role: "student",
      elements: { a: sticky({ id: "a", locked: true } as Partial<StickyElement>) },
      selectedIds: ["a"],
    });
    useBoardStore.getState().upsertElement({ ...sticky({ id: "a" }), data: { text: "", color: "yellow", locked: true } } as StickyElement, 2);
    expect(useBoardStore.getState().selectedIds).toEqual([]);
  });

  it("focuses one group member alone, then exits back to the whole group", () => {
    useBoardStore.setState({
      elements: {
        a: sticky({ id: "a", groupId: "g1" }),
        b: sticky({ id: "b", x: 240, groupId: "g1" }),
        c: sticky({ id: "c", x: 480 }),
      },
      selectedIds: [],
      focusedId: null,
    });

    useBoardStore.getState().setSelection(["a"]);
    expect(useBoardStore.getState().selectedIds.sort()).toEqual(["a", "b"]);

    useBoardStore.getState().focusElement("a");
    expect(useBoardStore.getState().focusedId).toBe("a");
    expect(useBoardStore.getState().selectedIds).toEqual(["a"]);

    // Re-selecting the focused element alone keeps it isolated (the editor does this before delete).
    useBoardStore.getState().setSelection(["a"]);
    expect(useBoardStore.getState().focusedId).toBe("a");
    expect(useBoardStore.getState().selectedIds).toEqual(["a"]);

    // Shift-click inside a focused group toggles only that element and leaves focus.
    useBoardStore.getState().toggleSelection("b");
    expect(useBoardStore.getState().selectedIds.sort()).toEqual(["a", "b"]);
    expect(useBoardStore.getState().focusedId).toBeNull();

    useBoardStore.getState().focusElement("a");
    useBoardStore.getState().exitFocus();
    expect(useBoardStore.getState().focusedId).toBeNull();
    expect(useBoardStore.getState().selectedIds.sort()).toEqual(["a", "b"]);
  });

  it("a normal selection of another element leaves focus", () => {
    useBoardStore.setState({
      elements: { a: sticky({ id: "a", groupId: "g1" }), b: sticky({ id: "b", x: 240, groupId: "g1" }) },
      selectedIds: ["a"],
      focusedId: "a",
    });
    useBoardStore.getState().setSelection(["b"]);
    expect(useBoardStore.getState().focusedId).toBeNull();
    expect(useBoardStore.getState().selectedIds.sort()).toEqual(["a", "b"]);
  });

  it("ungrouping while focused clears focus and ungroups every member", () => {
    useBoardStore.setState({
      elements: { a: sticky({ id: "a", groupId: "g1" }), b: sticky({ id: "b", x: 240, groupId: "g1" }) },
      selectedIds: ["a"],
      focusedId: "a",
    });
    useBoardStore.getState().ungroupSelected();
    expect(useBoardStore.getState().focusedId).toBeNull();
    expect(useBoardStore.getState().elements["a"]?.groupId).toBeUndefined();
    expect(useBoardStore.getState().elements["b"]?.groupId).toBeUndefined();
  });

  it("serialises live text patches and sends the latest keystrokes with a fresh base version", async () => {
    const base = { fontSize: 24, align: "left" as const, color: "#111827", marks: [] };
    const start = textElement({ id: "t1", version: 1, rev: 1, data: { ...base, text: "" } });
    useBoardStore.setState({ elements: { t1: start }, selectedIds: ["t1"] });

    let resolveFirst!: (ack: { ok: true; rev: number; element: TextElement }) => void;
    vi.mocked(emitElementUpdate).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve as never;
        }),
    );

    useBoardStore.getState().patchElement("t1", { data: { text: "hel" } }, { live: true });
    useBoardStore.getState().patchElement("t1", { data: { text: "hello" } }, { live: true });

    // The second patch waits for the first ack instead of racing it to the server.
    expect(vi.mocked(emitElementUpdate)).toHaveBeenCalledTimes(1);
    expect(useBoardStore.getState().elements["t1"]?.data).toMatchObject({ text: "hello" });

    resolveFirst({
      ok: true,
      rev: 2,
      element: textElement({ id: "t1", version: 2, rev: 2, data: { ...base, text: "hel" } }),
    });
    await flushAcks();
    expect(vi.mocked(emitElementUpdate)).toHaveBeenCalledTimes(2);
    // The coalesced follow-up starts from the version the server just confirmed.
    expect(vi.mocked(emitElementUpdate).mock.calls[1]?.[2]).toBe(2);
  });

  it("a live patch that fails rolls back silently without a toast", async () => {
    const toasts = collectToasts();
    const live = textElement({ id: "t1", data: { text: "keep", fontSize: 20, align: "left", color: "#111827", marks: [] } });
    useBoardStore.setState({ elements: { t1: live }, selectedIds: ["t1"] });
    vi.mocked(emitElementUpdate).mockResolvedValueOnce({ ok: false, error: "conflict" });

    useBoardStore.getState().patchElement("t1", { data: { text: "typo" } }, { live: true });
    expect(useBoardStore.getState().elements["t1"]?.data).toMatchObject({ text: "typo" });
    await flushAcks();

    expect(useBoardStore.getState().elements["t1"]?.data).toMatchObject({ text: "keep" });
    expect(toasts).toEqual([]);
  });

  it("keeps newer local text when an echo of an in-flight live patch arrives", async () => {
    const base = { fontSize: 24, align: "left" as const, color: "#111827", marks: [] };
    const start = textElement({ id: "t1", version: 1, rev: 1, data: { ...base, text: "" } });
    useBoardStore.setState({ elements: { t1: start }, selectedIds: ["t1"] });

    let resolveAck!: (ack: { ok: true; rev: number; element: TextElement }) => void;
    vi.mocked(emitElementUpdate).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAck = resolve as never;
        }),
    );

    useBoardStore.getState().patchElement("t1", { data: { text: "hel" } }, { live: true });
    useBoardStore.getState().patchElement("t1", { data: { text: "hello" } }, { live: true });

    // Broadcast of the first keystroke lands while the newer text is still local-only.
    useBoardStore.getState().upsertElement(textElement({ id: "t1", version: 2, rev: 2, data: { ...base, text: "hel" } }), 2);
    expect(useBoardStore.getState().elements["t1"]?.data).toMatchObject({ text: "hello" });

    resolveAck({ ok: true, rev: 2, element: textElement({ id: "t1", version: 2, rev: 2, data: { ...base, text: "hel" } }) });
    await flushAcks();
    expect(vi.mocked(emitElementUpdate)).toHaveBeenCalledTimes(2);
    expect(vi.mocked(emitElementUpdate).mock.calls[1]?.[1]).toMatchObject({ data: { text: "hello" } });
    // The coalesced follow-up settles with the newer text the server would have stored.
    await flushAcks();

    const state = useBoardStore.getState();
    expect(state.elements["t1"]?.data).toMatchObject({ text: "hello" });
    expect(state.rev).toBe(2);
  });

  it("ignores stale throttled echoes while a gesture commit ack is still in flight", async () => {
    const before = sticky({ id: "e1", x: 10, y: 20, rev: 1 });
    useBoardStore.setState({ elements: { e1: before } });

    let resolveAck!: (ack: { ok: true; rev: number; element: StickyElement }) => void;
    vi.mocked(emitElementUpdate).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveAck = resolve;
        }),
    );

    setGestureIds(["e1"]);
    useBoardStore.getState().commitGesture("e1", { x: 250, y: 20 }, before);
    setGestureIds([]);

    // An older intermediate gestureUpdate broadcast arrives before the commit ack.
    useBoardStore.getState().upsertElement(sticky({ id: "e1", x: 120, y: 20, rev: 2 }), 2);
    expect(useBoardStore.getState().elements["e1"]?.x).toBe(250);

    // Once the final commit ack settles, the authoritative server element is adopted.
    resolveAck({ ok: true, rev: 3, element: sticky({ id: "e1", x: 250, y: 20, rev: 3 }) });
    await flushAcks();
    expect(useBoardStore.getState().elements["e1"]?.x).toBe(250);
    expect(useBoardStore.getState().elements["e1"]?.rev).toBe(3);
  });

  it("createElementViaApi commits and upserts an element even while the socket is reconnecting", async () => {
    useBoardStore.setState({ connection: "connecting", rev: 4 });
    vi.mocked(createElementsBatch).mockImplementationOnce(async (_boardId, elements) => ({
      rev: 5,
      elements: elements.map((el) => ({ ...el, rev: 5 })),
    }));

    const id = await useBoardStore
      .getState()
      .createElementViaApi("video", { x: 100, y: 200 }, { uploadId: "up-1", url: "/uploads/clip.mp4", title: "clip.mp4", durationMs: 130_000, source: "upload" });

    expect(id).not.toBe("");
    const state = useBoardStore.getState();
    expect(state.rev).toBe(5);
    expect(state.elements[id]).toMatchObject({
      kind: "video",
      rev: 5,
      data: { uploadId: "up-1", url: "/uploads/clip.mp4", durationMs: 130_000 },
    });
  });

  it("createElementViaApi rejects without leaving a phantom element when the batch call fails", async () => {
    vi.mocked(createElementsBatch).mockRejectedValueOnce(new Error("This board is full."));
    await expect(
      useBoardStore.getState().createElementViaApi("video", { x: 0, y: 0 }, { uploadId: "up-2", url: "/uploads/v.mp4", title: "v.mp4", durationMs: 60_000, source: "upload" }),
    ).rejects.toThrow("This board is full.");
    expect(Object.keys(useBoardStore.getState().elements)).toHaveLength(0);
  });

  it("undoes and redoes element creation, patch, and deletion (remapping recreated ids)", async () => {
    const id = useBoardStore.getState().createElementAt("sticky", { x: 10, y: 20 });
    expect(useBoardStore.getState().canUndo).toBe(true);
    expect(useBoardStore.getState().canRedo).toBe(false);

    useBoardStore.getState().patchElement(id, { data: { text: "hello", fontSize: 22 } });
    expect(useBoardStore.getState().elements[id]?.data).toMatchObject({ text: "hello", fontSize: 22 });

    // Undo patch -> reverts text & fontSize
    useBoardStore.getState().undo();
    expect(useBoardStore.getState().elements[id]?.data).toMatchObject({ text: "", fontSize: 16 });
    expect(useBoardStore.getState().canRedo).toBe(true);

    // Undo create -> deletes element
    useBoardStore.getState().undo();
    expect(useBoardStore.getState().elements[id]).toBeUndefined();
    expect(vi.mocked(emitElementDelete)).toHaveBeenCalledWith(id);

    // Redo create -> recreates element with a fresh id
    useBoardStore.getState().redo();
    const recreatedIds = Object.keys(useBoardStore.getState().elements);
    expect(recreatedIds).toHaveLength(1);
    const newId = recreatedIds[0]!;
    expect(newId).not.toBe(id);

    // Redo patch -> applies text & fontSize onto the recreated element
    useBoardStore.getState().redo();
    expect(useBoardStore.getState().elements[newId]?.data).toMatchObject({ text: "hello", fontSize: 22 });
    expect(useBoardStore.getState().canRedo).toBe(false);
  });

  it("coalesces live typing patches into a single undo step once sealed", () => {
    useBoardStore.setState({
      elements: { s1: sticky({ id: "s1", data: { text: "", color: "yellow" } }) },
      selectedIds: ["s1"],
    });

    useBoardStore.getState().patchElement("s1", { data: { text: "h" } }, { live: true });
    useBoardStore.getState().patchElement("s1", { data: { text: "hi" } }, { live: true });
    useBoardStore.getState().patchElement("s1", { data: { text: "hit" } }, { live: true });
    useBoardStore.getState().setEditing(null);

    useBoardStore.getState().undo();
    expect((useBoardStore.getState().elements["s1"] as StickyElement).data.text).toBe("");
    expect(useBoardStore.getState().canUndo).toBe(false);

    useBoardStore.getState().redo();
    expect((useBoardStore.getState().elements["s1"] as StickyElement).data.text).toBe("hit");
  });

  it("batches multi-element delete and multi-element drag into single undo steps", () => {
    const a = sticky({ id: "a", x: 0, y: 0 });
    const b = sticky({ id: "b", x: 100, y: 0 });
    useBoardStore.setState({ elements: { a, b }, selectedIds: ["a", "b"] });

    useBoardStore.getState().commitGestures([
      { id: "a", patch: { x: 40, y: 20 }, before: a },
      { id: "b", patch: { x: 140, y: 20 }, before: b },
    ]);
    expect(useBoardStore.getState().elements["a"]?.x).toBe(40);
    expect(useBoardStore.getState().elements["b"]?.x).toBe(140);

    useBoardStore.getState().deleteSelected();
    expect(Object.keys(useBoardStore.getState().elements)).toEqual([]);

    // One undo restores both deleted elements
    useBoardStore.getState().undo();
    const restored = Object.values(useBoardStore.getState().elements);
    expect(restored).toHaveLength(2);
    expect(restored.map((e) => e.x).sort((x, y) => x - y)).toEqual([40, 140]);

    // Next undo reverts the batch drag on both restored elements
    useBoardStore.getState().undo();
    const movedBack = Object.values(useBoardStore.getState().elements);
    expect(movedBack.map((e) => e.x).sort((x, y) => x - y)).toEqual([0, 100]);
  });

  it("records imported elements as a single undoable and redoable action", () => {
    const imp1 = sticky({ id: "imp-1", x: 10, y: 10 });
    const imp2 = sticky({ id: "imp-2", x: 200, y: 10 });
    useBoardStore.getState().recordImportedElements([imp1, imp2], 12);
    expect(useBoardStore.getState().rev).toBe(12);
    expect(useBoardStore.getState().canUndo).toBe(true);
    expect(Object.keys(useBoardStore.getState().elements).sort()).toEqual(["imp-1", "imp-2"]);

    useBoardStore.getState().undo();
    expect(Object.keys(useBoardStore.getState().elements)).toEqual([]);
    expect(vi.mocked(emitElementDelete)).toHaveBeenCalledWith("imp-1");
    expect(vi.mocked(emitElementDelete)).toHaveBeenCalledWith("imp-2");

    useBoardStore.getState().redo();
    expect(Object.keys(useBoardStore.getState().elements)).toHaveLength(2);
    expect(vi.mocked(createElementsBatch)).toHaveBeenCalledTimes(1);
  });

  it("skips pinned and locked-for-all elements on deleteSelected, strips pinned on duplicate, and supports undo for visibility/pinned", () => {
    const open = sticky({ id: "open", x: 0, y: 0 });
    const pinned = { ...sticky({ id: "pin", x: 100, y: 0 }), data: { text: "stay", color: "yellow", pinned: true } } as StickyElement;
    const lockedAll = {
      ...sticky({ id: "lock", x: 200, y: 0 }),
      data: { text: "secret", color: "yellow", visibility: "locked", locked: true },
    } as StickyElement;

    useBoardStore.setState({
      role: "teacher",
      elements: { open, pin: pinned, lock: lockedAll },
      selectedIds: ["open", "pin", "lock"],
    });

    // Teacher can select locked-for-all elements, but deleteSelected keeps pinned and locked-for-all intact.
    useBoardStore.getState().deleteSelected();
    expect(Object.keys(useBoardStore.getState().elements).sort()).toEqual(["lock", "pin"]);
    expect(useBoardStore.getState().selectedIds.sort()).toEqual(["lock", "pin"]);
    expect(vi.mocked(emitElementDelete)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(emitElementDelete)).toHaveBeenCalledWith("open");

    // Duplicate skips locked-for-all and creates unpinned copies of pinned elements.
    useBoardStore.getState().duplicateSelected();
    const created = vi.mocked(emitElementCreate).mock.calls.map(([el]) => el);
    expect(created).toHaveLength(1);
    expect((created[0]?.data as Record<string, unknown>)["pinned"]).toBeUndefined();

    // Undo / redo visibility and pinned changes.
    useBoardStore.getState().patchElement("open", { data: { visibility: "locked", locked: true } });
    // Restore "open" first so it exists in state for visibility undo test:
    useBoardStore.setState({ elements: { open: sticky({ id: "open" }) } });
    useBoardStore.getState().patchElement("open", { data: { visibility: "locked", locked: true } });
    expect((useBoardStore.getState().elements["open"]?.data as Record<string, unknown>)["visibility"]).toBe("locked");
    useBoardStore.getState().undo();
    expect((useBoardStore.getState().elements["open"]?.data as Record<string, unknown>)["visibility"]).toBe("everyone");

    useBoardStore.getState().patchElement("open", { data: { pinned: true } });
    expect((useBoardStore.getState().elements["open"]?.data as Record<string, unknown>)["pinned"]).toBe(true);
    useBoardStore.getState().undo();
    expect((useBoardStore.getState().elements["open"]?.data as Record<string, unknown>)["pinned"]).toBe(false);
  });

  it("allows teacher selection of locked-for-all elements while dropping them for students", () => {
    const lockedAll = {
      ...sticky({ id: "lock-vis" }),
      data: { text: "secret", color: "yellow", visibility: "locked", locked: true },
    } as StickyElement;

    useBoardStore.setState({ role: "teacher", elements: { "lock-vis": lockedAll }, selectedIds: [] });
    useBoardStore.getState().setSelection(["lock-vis"]);
    expect(useBoardStore.getState().selectedIds).toEqual(["lock-vis"]);

    useBoardStore.setState({ role: "student" });
    useBoardStore.getState().setSelection(["lock-vis"]);
    expect(useBoardStore.getState().selectedIds).toEqual([]);
  });

  it("creates text elements with default fontSize proportional to the current zoom (16 at 100%)", () => {
    const initialZoom = useViewportStore.getState().k;
    try {
      useViewportStore.setState({ k: 1 });
      const id100 = useBoardStore.getState().createElementAt("text", { x: 0, y: 0 });
      expect((useBoardStore.getState().elements[id100]?.data as { fontSize: number }).fontSize).toBe(16);

      useViewportStore.setState({ k: 0.5 });
      const id50 = useBoardStore.getState().createElementAt("text", { x: 0, y: 0 });
      expect((useBoardStore.getState().elements[id50]?.data as { fontSize: number }).fontSize).toBe(32);

      useViewportStore.setState({ k: 2 });
      const id200 = useBoardStore.getState().createElementAt("text", { x: 0, y: 0 });
      expect((useBoardStore.getState().elements[id200]?.data as { fontSize: number }).fontSize).toBe(8);

      const idExplicit = useBoardStore.getState().createElementAt("text", { x: 0, y: 0 }, { fontSize: 42 });
      expect((useBoardStore.getState().elements[idExplicit]?.data as { fontSize: number }).fontSize).toBe(42);
    } finally {
      useViewportStore.setState({ k: initialZoom });
    }
  });

  it("discards a newly placed text element if editing ends without anything written and leaves undo clean", () => {
    const store = useBoardStore.getState();
    const id = store.createElementAt("text", { x: 10, y: 20 });
    expect(useBoardStore.getState().elements[id]).toBeDefined();
    expect(useBoardStore.getState().canUndo).toBe(true);

    store.setSelection([id]);
    store.setEditing(id);
    store.setEditing(null);

    expect(useBoardStore.getState().elements[id]).toBeUndefined();
    expect(useBoardStore.getState().selectedIds).toEqual([]);
    expect(useBoardStore.getState().canUndo).toBe(false);
    expect(emitElementDelete).toHaveBeenCalledWith(id);
  });

  it("discards an unwritten text element when deselected without editing", () => {
    const store = useBoardStore.getState();
    const id = store.createElementAt("text", { x: 10, y: 20 });
    store.setSelection([id]);
    expect(useBoardStore.getState().elements[id]).toBeDefined();

    store.clearSelection();
    expect(useBoardStore.getState().elements[id]).toBeUndefined();
    expect(emitElementDelete).toHaveBeenCalledWith(id);
  });

  it("keeps a text element if text was written and then deleted back to empty", () => {
    const store = useBoardStore.getState();
    const id = store.createElementAt("text", { x: 10, y: 20 });
    store.setSelection([id]);
    store.setEditing(id);

    store.patchElement(id, { data: { text: "hello", marks: [] } }, { live: true });
    store.patchElement(id, { data: { text: "", marks: [] } });
    store.setEditing(null);
    store.clearSelection();

    expect(useBoardStore.getState().elements[id]).toBeDefined();
    expect((useBoardStore.getState().elements[id]?.data as { text: string }).text).toBe("");
    expect(emitElementDelete).not.toHaveBeenCalled();
  });

  it("preserves an unwritten text element across preserveUnwritten blur until deselected or written", () => {
    const store = useBoardStore.getState();
    const id = store.createElementAt("text", { x: 10, y: 20 });
    store.setSelection([id]);
    store.setEditing(id);

    // Moving focus to the selection toolbar keeps it alive while selected
    store.setEditing(null, { preserveUnwritten: true });
    expect(useBoardStore.getState().elements[id]).toBeDefined();

    // Deselecting without writing discards it
    store.clearSelection();
    expect(useBoardStore.getState().elements[id]).toBeUndefined();
  });
});

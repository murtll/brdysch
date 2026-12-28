// Drives the real services + real sqlite DB through a fake socket, so room routing, gating and
// broadcasts are exercised without any network listener.

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../auth/idClient", () => ({
  fetchIdUsersBatch: async (ids: readonly string[]) => {
    const map = new Map<string, { id: string; email: string; name: string; avatarUrl: string | null; theme: "light" | "dark"; createdAt: number }>();
    for (const u of [TEACHER, STUDENT, STUDENT2, OUTSIDER]) {
      if (ids.includes(u.id)) map.set(u.id, u);
    }
    return map;
  },
}));
import { createElement } from "../../shared/elements";
import { createTableData } from "../../shared/table";
import type { JoinAck, MutAck, ServerToClientEvents, SocketData } from "../../shared/socket";
import type { Element, Id, UserPublic } from "../../shared/types";
import type { AttachHandlers, Deps, InboundEvent, SocketLike } from "./boardSocket";
import { createTestBucket, createTestSchema, dropTestBucket, type TestSchema } from "../db/testHelpers";
import type * as DbModule from "../db/index";
import { PresenceRegistry } from "./presence";

type JoinOk = Extract<JoinAck, { ok: true }>;
type MutOk = Extract<MutAck, { ok: true }>;

const BOARD = "board-realtime";
const TEACHER: UserPublic = { id: "user-teacher", email: "teacher@example.com", avatarUrl: null, sidebarPosition: "left", theme: "light", name: "Ms. Rivera", createdAt: 1 };
const STUDENT: UserPublic = { id: "user-student", email: "student@example.com", avatarUrl: null, sidebarPosition: "left", theme: "light", name: "Alex Chen", createdAt: 2 };
const STUDENT2: UserPublic = { id: "user-student2", email: "student2@example.com", avatarUrl: null, sidebarPosition: "left", theme: "light", name: "Mia Park", createdAt: 3 };
const OUTSIDER: UserPublic = { id: "user-outsider", email: "outsider@example.com", avatarUrl: null, sidebarPosition: "left", theme: "light", name: "Sam Lee", createdAt: 4 };

// Every fake socket registers here so a room emit reaches the other members of that room.
const sockets = new Set<FakeSocket>();

interface Delivery {
  event: string;
  payload: unknown;
}

class FakeSocket implements SocketLike {
  readonly id: string;
  readonly data: SocketData;
  readonly rooms = new Set<string>();
  readonly emitted: Delivery[] = [];
  readonly received: Delivery[] = [];
  private readonly handlers = new Map<InboundEvent, (...args: unknown[]) => void>();

  constructor(id: string, user: UserPublic) {
    this.id = id;
    this.data = { user };
    sockets.add(this);
  }

  on(event: InboundEvent, handler: (...args: unknown[]) => void): void {
    this.handlers.set(event, handler);
  }

  emit(event: keyof ServerToClientEvents, payload: unknown): void {
    this.emitted.push({ event, payload });
  }

  join(room: string): void {
    this.rooms.add(room);
  }

  leave(room: string): void {
    this.rooms.delete(room);
  }

  to(room: string): { emit(event: keyof ServerToClientEvents, payload: unknown): void } {
    return {
      emit: (event, payload) => {
        for (const peer of sockets) {
          if (peer === this) continue;
          if (!peer.rooms.has(room)) continue;
          peer.received.push({ event, payload });
        }
      },
    };
  }

  // Returns every ack the handler produced; an empty array means the handler never replied.
  async send(event: InboundEvent, payload?: unknown): Promise<unknown[]> {
    const handler = this.handlers.get(event);
    if (!handler) throw new Error(`no handler registered for ${event}`);
    const acks: unknown[] = [];
    await handler(payload, (res: unknown) => {
      acks.push(res);
    });
    return acks;
  }

  payloads(event: string, channel: "emitted" | "received" = "received"): unknown[] {
    return this[channel].filter((delivery) => delivery.event === event).map((delivery) => delivery.payload);
  }
}

let schema: TestSchema;
let store: typeof DbModule;
let bucket: string;
let presence: PresenceRegistry;
let deps: Deps;
let attach: AttachHandlers;
let closeApp: (() => Promise<void>) | null = null;

let teacherSock: FakeSocket;
let studentSock: FakeSocket;
let student2Sock: FakeSocket;

function sticky(id: Id, createdBy: Id, x = 0, y = 0): Element {
  return createElement("sticky", { id, boardId: BOARD, createdBy, x, y });
}

async function seed(): Promise<void> {
  const now = Date.now();
  await store.query(
    "INSERT INTO boards (id, title, owner_id, rev, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6)",
    [BOARD, "Present Simple", TEACHER.id, 0, now, now],
  );
  const insertMember = "INSERT INTO board_members (board_id, user_id, role, created_at) VALUES ($1, $2, $3, $4)";
  await store.query(insertMember, [BOARD, TEACHER.id, "teacher", now]);
  await store.query(insertMember, [BOARD, STUDENT.id, "student", now]);
  await store.query(insertMember, [BOARD, STUDENT2.id, "student", now]);
}

async function open(user: UserPublic, id = `conn-${user.id}`): Promise<FakeSocket> {
  const sock = new FakeSocket(id, user);
  attach(sock, deps);
  return sock;
}

async function joinSocket(sock: FakeSocket, sinceRev?: number): Promise<JoinOk> {
  const payload = sinceRev === undefined ? { boardId: BOARD } : { boardId: BOARD, sinceRev };
  const [ack] = await sock.send("board.join", payload);
  expect(ack).toMatchObject({ ok: true });
  return ack as JoinOk;
}

async function boardRev(): Promise<number> {
  const rows = await store.query<{ rev: number }>("SELECT rev FROM boards WHERE id = $1", [BOARD]);
  return Number(rows[0]?.rev ?? 0);
}

async function createSticky(sock: FakeSocket, id: Id, x = 0, y = 0): Promise<MutOk> {
  const [ack] = await sock.send("element.create", { element: sticky(id, sock.data.user.id, x, y) });
  expect(ack).toMatchObject({ ok: true });
  return ack as MutOk;
}

beforeAll(async () => {
  schema = await createTestSchema("realtime");
  bucket = createTestBucket("realtime");
  process.env.NODE_ENV = "test";

  // Imports stay dynamic: the pool reads DATABASE_URL when server/lib/config.ts is first evaluated.
  store = await import("../db/index");
  await store.applyMigrations();
  const { buildApp } = await import("../app");
  const app = await buildApp();
  closeApp = () => app.close();

  attach = (await import("./boardSocket")).attachHandlers;

  const [boards, boardsDb, elements, widgets] = await Promise.all([
    import("../services/boards"),
    import("../db/boards"),
    import("../services/elements"),
    import("../services/widgets"),
  ]);

  presence = new PresenceRegistry();
  deps = {
    getRole: boards.getRole,
    boardRev: async (boardId) => (await boardsDb.findBoard(boardId))?.rev ?? null,
    joinBoard: boards.getBoardSnapshot,
    createElement: elements.createElementAsUser,
    updateElement: elements.updateElementAsUser,
    deleteElement: elements.deleteElementAsUser,
    widgetControl: widgets.applyWidgetControl,
    widgetRespond: widgets.submitWidgetResponse,
    widgetResponses: widgets.getWidgetResponses,
    presence,
  };

  await seed();
});

afterAll(async () => {
  await closeApp?.();
  await store.closeDb();
  await dropTestBucket(bucket);
  await schema.cleanup();
});

beforeEach(async () => {
  sockets.clear();
  await presence.clear();
  // Every test starts from an empty board so revs and snapshots are deterministic.
  await store.query("DELETE FROM widget_responses");
  await store.query("DELETE FROM elements");
  await store.query("UPDATE boards SET rev = 0");
  // Some tests remove members; always start from the seeded matrix.
  const resetMember =
    "INSERT INTO board_members (board_id, user_id, role, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT (board_id, user_id) DO UPDATE SET role = EXCLUDED.role";
  await store.query(resetMember, [BOARD, STUDENT.id, "student", 2]);
  await store.query(resetMember, [BOARD, STUDENT2.id, "student", 3]);
  teacherSock = new FakeSocket("conn-teacher", TEACHER);
  studentSock = new FakeSocket("conn-student", STUDENT);
  student2Sock = new FakeSocket("conn-student2", STUDENT2);
  for (const sock of [teacherSock, studentSock, student2Sock]) attach(sock, deps);
});

describe("board.join", () => {
  it("returns a snapshot with self, role and serverNow when no sinceRev is given", async () => {
    const ack = await joinSocket(student2Sock);
    expect(ack).toMatchObject({
      mode: "snapshot",
      role: "student",
      rev: 0,
      elements: [],
      self: STUDENT2,
      board: { id: BOARD },
    });
    expect(typeof ack.serverNow).toBe("number");
    expect(ack.members.map((member) => member.userId).sort()).toEqual([TEACHER.id, STUDENT.id, STUDENT2.id].sort());
    expect(student2Sock.rooms.has(`board:${BOARD}`)).toBe(true);
    expect(student2Sock.data.role).toBe("student");
    expect(student2Sock.data.boardId).toBe(BOARD);
  });

  it("returns only rows newer than sinceRev, tombstones included", async () => {
    await joinSocket(studentSock);
    await createSticky(studentSock, "el-keep");
    const deleted = await createSticky(studentSock, "el-gone");
    await studentSock.send("element.delete", { id: "el-gone" });

    const late = await open(STUDENT2, "conn-late");
    const ack = await joinSocket(late, deleted.rev - 1);
    expect(ack.mode).toBe("delta");
    expect(ack.elements).toHaveLength(1);
    expect(ack.elements[0]).toMatchObject({ id: "el-gone", deleted: true });
  });

  it("falls back to a snapshot when sinceRev is ahead of the board rev", async () => {
    await joinSocket(studentSock);
    await createSticky(studentSock, "el-snap");
    const late = await open(STUDENT2, "conn-late");
    const ack = await joinSocket(late, 9_999);
    expect(ack.mode).toBe("snapshot");
    expect(ack.elements.map((element) => element.id)).toEqual(["el-snap"]);
  });

  it("rejects a non-member with forbidden", async () => {
    const outsider = await open(OUTSIDER);
    const [ack] = await outsider.send("board.join", { boardId: BOARD });
    expect(ack).toMatchObject({ ok: false, error: "forbidden" });
    expect(outsider.rooms.size).toBe(0);
  });

  it("acks validation_error for a malformed payload instead of hanging", async () => {
    for (const payload of [{}, { boardId: "" }, { boardId: 42 }, { boardId: BOARD, sinceRev: -1 }, null]) {
      const [ack] = await student2Sock.send("board.join", payload);
      expect(ack).toMatchObject({ ok: false, error: "validation_error" });
    }
  });
});

describe("element.create", () => {
  it("lets a student create an element and broadcasts it", async () => {
    await joinSocket(student2Sock);
    const [ack] = await student2Sock.send("element.create", { element: sticky("el-student", STUDENT2.id) });
    expect(ack).toMatchObject({ ok: true });
    expect(student2Sock.payloads("element.created", "emitted")).toHaveLength(1);
  });

  it("rejects a non-member with forbidden and broadcasts nothing", async () => {
    const outsider = await open(OUTSIDER);
    await joinSocket(outsider).catch(() => undefined);
    const [ack] = await outsider.send("element.create", { element: sticky("el-outsider", OUTSIDER.id) });
    expect(ack).toEqual({ ok: false, error: "forbidden" });
    expect(outsider.emitted).toEqual([]);
  });

  it("broadcasts element.created to the room, sender included, with a bumped rev", async () => {
    await joinSocket(teacherSock);
    await joinSocket(studentSock);
    const ack = await createSticky(studentSock, "el-1", 40, 80);

    expect(ack.rev).toBe(1);
    expect(ack.element).toMatchObject({ id: "el-1", version: 1, rev: 1, x: 40, y: 80, deleted: false });

    expect(studentSock.payloads("element.created", "emitted")).toEqual([{ element: ack.element, rev: 1 }]);
    expect(teacherSock.payloads("element.created")).toEqual([{ element: ack.element, rev: 1 }]);
  });

  it("forbids creation before joining a board", async () => {
    const [ack] = await studentSock.send("element.create", { element: sticky("el-loose", STUDENT.id) });
    expect(ack).toEqual({ ok: false, error: "forbidden" });
  });

  it("acks validation_error for a payload without an element", async () => {
    await joinSocket(studentSock);
    const [ack] = await studentSock.send("element.create", { element: "nope" });
    expect(ack).toEqual({ ok: false, error: "validation_error" });
  });
});

describe("locked fragments and fill-gaps answers", () => {
  it("hides a locked element's data from students and refuses their edits and deletes", async () => {
    await joinSocket(teacherSock);
    await joinSocket(studentSock);
    const [created] = await teacherSock.send("element.create", {
      element: createElement("sticky", { id: "el-lock", boardId: BOARD, createdBy: TEACHER.id, x: 0, y: 0, data: { text: "secret", color: "yellow" } }),
    });
    expect(created).toMatchObject({ ok: true });

    const [locked] = await teacherSock.send("element.update", {
      id: "el-lock",
      patch: { data: { locked: true } },
      baseVersion: 1,
    });
    expect(locked).toMatchObject({ ok: true });

    // The teacher got the full sticky back, the student only a locked stub.
    const studentBroadcast = studentSock.payloads("element.updated")[0] as { element: Element };
    expect(studentBroadcast.element.data).toEqual({ locked: true });
    expect(teacherSock.payloads("element.updated", "emitted").at(-1)).toMatchObject({
      element: { data: { text: "secret", color: "yellow", locked: true } },
    });

    // A late student snapshot is redacted too.
    const late = await open(STUDENT2, "conn-late-locked");
    const ack = await joinSocket(late);
    expect(ack.elements.find((element) => element.id === "el-lock")?.data).toEqual({ locked: true });

    const [patch] = await studentSock.send("element.update", { id: "el-lock", patch: { data: { text: "hacked" } }, baseVersion: 2 });
    expect(patch).toEqual({ ok: false, error: "forbidden" });
    const [unlock] = await studentSock.send("element.update", { id: "el-lock", patch: { data: { locked: false } }, baseVersion: 2 });
    expect(unlock).toEqual({ ok: false, error: "forbidden" });
    const [remove] = await studentSock.send("element.delete", { id: "el-lock" });
    expect(remove).toEqual({ ok: false, error: "forbidden" });
  });

  it("never sends the fill-gaps template answers to students", async () => {
    await joinSocket(teacherSock);
    await joinSocket(studentSock);
    const [created] = await teacherSock.send("element.create", {
      element: createElement("fill-gaps", {
        id: "el-fillGaps",
        boardId: BOARD,
        createdBy: TEACHER.id,
        x: 0,
        y: 0,
        data: { title: "Gaps", template: "She ___(goes) to school.", phase: "idle" },
      }),
    });
    expect(created).toMatchObject({ ok: true });
    // The teacher always sees the full template, the student only the stripped prompt.
    expect((created as MutOk).element?.data).toMatchObject({ template: "She ___(goes) to school." });
    const studentView = studentSock.payloads("element.created")[0] as { element: Element };
    expect(studentView.element.data).toMatchObject({ template: "She ___ to school.", phase: "running" });

    // There is no Reveal control anymore; a reset keeps the answers hidden from students.
    await teacherSock.send("widget.control", { elementId: "el-fillGaps", action: { type: "fill-gaps.reset" } });
    const afterReset = studentSock.payloads("element.updated").at(-1) as { element: Element };
    expect(afterReset.element.data).toMatchObject({ template: "She ___ to school." });
    const [reveal] = await teacherSock.send("widget.control", {
      elementId: "el-fillGaps",
      action: { type: "fill-gaps.reveal" } as never,
    });
    expect(reveal).toMatchObject({ ok: false });
    const stillHidden = studentSock.payloads("element.updated").at(-1) as { element: Element };
    expect(stillHidden.element.data).toMatchObject({ template: "She ___ to school." });
  });

  it("accepts fill-gaps typing and checks from a student without leaking the key in the ack", async () => {
    await joinSocket(teacherSock);
    await joinSocket(studentSock);
    const [created] = await teacherSock.send("element.create", {
      element: createElement("fill-gaps", {
        id: "el-fillGaps-live",
        boardId: BOARD,
        createdBy: TEACHER.id,
        x: 0,
        y: 0,
        data: { title: "Gaps", template: "She ___(goes) to school and they ___(play).", phase: "running" },
      }),
    });
    expect(created).toMatchObject({ ok: true });

    const [typed] = await studentSock.send("widget.control", {
      elementId: "el-fillGaps-live",
      action: { type: "fill-gaps.input", blankId: "b1", value: "go" },
    });
    expect(typed).toMatchObject({ ok: true, element: { data: { phase: "running", entries: { b1: "go" } } } });
    // The student's own ack and the teacher's broadcast never include the answer key.
    expect((typed as MutOk).element?.data).toMatchObject({ template: "She ___ to school and they ___." });
    const teacherView = teacherSock.payloads("element.updated").at(-1) as { element: Element };
    expect(teacherView.element.data).toMatchObject({ template: "She ___(goes) to school and they ___(play)." });

    const [checked] = await studentSock.send("widget.control", {
      elementId: "el-fillGaps-live",
      action: { type: "fill-gaps.check", blankId: "b1", value: "go" },
    });
    expect(checked).toMatchObject({ ok: true });
    // A new widget allows three attempts, so the key stays hidden while the blank can be retried.
    expect((checked as MutOk).element?.data).toMatchObject({
      checks: { b1: { correct: false, history: [{ value: "go", correct: false }] } },
    });
    expect((checked as MutOk).element?.data).toMatchObject({ template: "She ___ to school and they ___." });
    expect(((checked as MutOk).element?.data as { checks: Record<string, { answer?: string }> }).checks["b1"]?.answer).toBeUndefined();

    // The teacher sees the key throughout, and the student gets it once the blank is locked out.
    const teacherCheck = teacherSock.payloads("element.updated").at(-1) as { element: Element };
    expect(teacherCheck.element.data).toMatchObject({ checks: { b1: { correct: false, answer: "goes" } } });
    let lastAck: MutOk | null = null;
    for (const attempt of ["went", "gone"]) {
      const [retried] = await studentSock.send("widget.control", {
        elementId: "el-fillGaps-live",
        action: { type: "fill-gaps.check", blankId: "b1", value: attempt },
      });
      expect(retried).toMatchObject({ ok: true });
      lastAck = retried as MutOk;
    }
    const finalView = lastAck?.element;
    expect(finalView?.data).toMatchObject({
      checks: {
        b1: {
          correct: false,
          answer: "goes",
          attempts: 3,
          history: [
            { value: "go", correct: false },
            { value: "went", correct: false },
            { value: "gone", correct: false },
          ],
        },
      },
    });

    // Structural controls (reset, template edits) stay teacher-only for students.
    const [reset] = await studentSock.send("widget.control", {
      elementId: "el-fillGaps-live",
      action: { type: "fill-gaps.reset" },
    });
    expect(reset).toEqual({ ok: false, error: "forbidden" });
  });
});

describe("rich text marks", () => {
  it("clamps marks, accepts hex colours and rejects malformed marks or colours", async () => {
    await joinSocket(teacherSock);
    const [created] = await teacherSock.send("element.create", {
      element: createElement("text", {
        id: "el-rich",
        boardId: BOARD,
        createdBy: TEACHER.id,
        x: 0,
        y: 0,
        data: {
          text: "hello",
          marks: [
            { start: -5, end: 99, bold: true, color: "#DC2626" },
            { start: 2, end: 2, italic: true },
          ],
        },
      }),
    });
    expect(created).toMatchObject({ ok: true });
    expect((created as MutOk).element).toBeDefined();
    expect(((created as MutOk).element as { data: { marks: unknown } }).data.marks).toEqual([
      { start: 0, end: 5, bold: true, color: "#dc2626" },
    ]);

    const [badMarks] = await teacherSock.send("element.update", {
      id: "el-rich",
      patch: { data: { marks: "nope" } },
      baseVersion: 1,
    });
    expect(badMarks).toEqual({ ok: false, error: "validation_error" });

    const [badColor] = await teacherSock.send("element.update", {
      id: "el-rich",
      patch: { data: { marks: [{ start: 0, end: 2, color: "red" }] } },
      baseVersion: 1,
    });
    expect(badColor).toEqual({ ok: false, error: "validation_error" });

    const [ok] = await teacherSock.send("element.update", {
      id: "el-rich",
      patch: { data: { marks: [{ start: 0, end: 2, italic: true, color: "#2563eb" }] } },
      baseVersion: 1,
    });
    expect(ok).toMatchObject({ ok: true });
  });
});

describe("automatic answer checks and student gestures", () => {
  it("returns a per-answer verdict in the widget.respond ack", async () => {
    await joinSocket(teacherSock);
    await joinSocket(studentSock);
    const [created] = await teacherSock.send("element.create", {
      element: createElement("quiz", {
        id: "el-verdict-quiz",
        boardId: BOARD,
        createdBy: TEACHER.id,
        x: 0,
        y: 0,
        data: {
          title: "Quiz",
          phase: "running",
          currentIndex: 0,
          questions: [
            { id: "q1", prompt: "One", choices: ["a", "b"], correctIndex: 0 },
            { id: "q2", prompt: "Two", choices: ["a", "b"], correctIndex: 1 },
          ],
        },
      }),
    });
    expect(created).toMatchObject({ ok: true });

    const [ack] = await studentSock.send("widget.respond", {
      elementId: "el-verdict-quiz",
      response: { kind: "quiz", answers: [{ questionId: "q1", choiceIndex: 0 }, { questionId: "q2", choiceIndex: 0 }] },
    });
    expect(ack).toMatchObject({
      ok: true,
      verdict: { score: 1, maxScore: 2, details: [{ id: "q1", correct: true }, { id: "q2", correct: false }] },
    });
  });

  it("lets a student flip a flashcard but not run other widget controls", async () => {
    await joinSocket(teacherSock);
    await joinSocket(studentSock);
    const [created] = await teacherSock.send("element.create", {
      element: createElement("flashcards", {
        id: "el-flip-cards",
        boardId: BOARD,
        createdBy: TEACHER.id,
        x: 0,
        y: 0,
        data: { title: "Deck", cards: [{ id: "c1", front: "go", back: "went" }], order: [0], index: 0, flipped: false },
      }),
    });
    expect(created).toMatchObject({ ok: true });

    const [flip] = await studentSock.send("widget.control", {
      elementId: "el-flip-cards",
      action: { type: "flashcards.flip" },
    });
    expect(flip).toMatchObject({ ok: true, element: { data: { flipped: true } } });
    expect(teacherSock.payloads("element.updated")).toHaveLength(1);

    const [next] = await studentSock.send("widget.control", {
      elementId: "el-flip-cards",
      action: { type: "flashcards.next" },
    });
    expect(next).toEqual({ ok: false, error: "forbidden" });
  });
});

describe("fill-gaps creation", () => {
  it("accepts a default fill-gaps element straight from the picker", async () => {
    await joinSocket(teacherSock);
    const [ack] = await teacherSock.send("element.create", {
      element: createElement("fill-gaps", { id: "el-fillGaps-new", boardId: BOARD, createdBy: TEACHER.id, x: 0, y: 0 }),
    });
    expect(ack).toMatchObject({ ok: true });
    expect((ack as MutOk).element).toMatchObject({ kind: "fill-gaps" });
  });
});

describe("student widget edits", () => {
  it("lets a student patch sticky data but not quiz questions or answer keys", async () => {
    await joinSocket(teacherSock);
    await joinSocket(studentSock);
    await createSticky(studentSock, "el-sticky");
    const [stickyPatch] = await studentSock.send("element.update", {
      id: "el-sticky",
      patch: { data: { text: "student note" } },
      baseVersion: 1,
    });
    expect(stickyPatch).toMatchObject({ ok: true });

    const [created] = await teacherSock.send("element.create", {
      element: createElement("quiz", {
        id: "el-quiz-guard",
        boardId: BOARD,
        createdBy: TEACHER.id,
        x: 0,
        y: 0,
        data: {
          title: "Quiz",
          questions: [{ id: "q1", prompt: "She ___ tea.", choices: ["drinks", "drink"], correctIndex: 0 }],
        },
      }),
    });
    expect(created).toMatchObject({ ok: true });

    const [hacked] = await studentSock.send("element.update", {
      id: "el-quiz-guard",
      patch: { data: { questions: [{ id: "q1", prompt: "x", choices: ["a", "b"], correctIndex: 1 }] } },
      baseVersion: 1,
    });
    expect(hacked).toEqual({ ok: false, error: "forbidden" });
  });

  it("only lets the teacher drive shared media playback", async () => {
    await joinSocket(teacherSock);
    await joinSocket(studentSock);
    const [created] = await teacherSock.send("element.create", {
      element: createElement("audio", {
        id: "el-audio",
        boardId: BOARD,
        createdBy: TEACHER.id,
        x: 0,
        y: 0,
        data: { uploadId: "u1", url: "/uploads/u1.mp3", title: "Clip", durationMs: 1000, source: "upload" },
      }),
    });
    expect(created).toMatchObject({ ok: true });

    const playback = { playing: true, positionMs: 0, startedAt: 1000 };
    const [student] = await studentSock.send("element.update", {
      id: "el-audio",
      patch: { data: { playback } },
      baseVersion: 1,
    });
    expect(student).toEqual({ ok: false, error: "forbidden" });

    const [teacher] = await teacherSock.send("element.update", {
      id: "el-audio",
      patch: { data: { playback } },
      baseVersion: 1,
    });
    expect(teacher).toMatchObject({ ok: true, element: { data: { playback } } });
  });
});

describe("element.update", () => {
  it("applies a stale second patch and reports it as rebased", async () => {
    await joinSocket(teacherSock);
    await joinSocket(studentSock);
    await createSticky(studentSock, "el-2");

    const [first] = await studentSock.send("element.update", { id: "el-2", patch: { x: 40 }, baseVersion: 1 });
    expect(first).toMatchObject({ ok: true, rev: 2, rebased: false });
    expect((first as MutOk).element).toMatchObject({ x: 40, version: 2 });

    const [second] = await studentSock.send("element.update", { id: "el-2", patch: { y: 80 }, baseVersion: 1 });
    expect(second).toMatchObject({ ok: true, rev: 3, rebased: true });
    expect((second as MutOk).element).toMatchObject({ x: 40, y: 80, version: 3, rev: 3 });

    expect(teacherSock.payloads("element.updated")).toHaveLength(2);
  });

  it("lets another student patch and rejects an unknown field", async () => {
    await joinSocket(studentSock);
    await joinSocket(student2Sock);
    await createSticky(studentSock, "el-3");

    const [allowed] = await student2Sock.send("element.update", { id: "el-3", patch: { x: 8 }, baseVersion: 1 });
    expect(allowed).toMatchObject({ ok: true });

    const [invalid] = await studentSock.send("element.update", { id: "el-3", patch: { colour: "red" }, baseVersion: 1 });
    expect(invalid).toMatchObject({ ok: false, error: "validation_error" });

    const [missing] = await studentSock.send("element.update", { id: "el-3", patch: { x: 8 } });
    expect(missing).toEqual({ ok: false, error: "validation_error" });
  });
});

describe("element.delete", () => {
  it("tombstones the row and broadcasts element.deleted", async () => {
    await joinSocket(teacherSock);
    await joinSocket(studentSock);
    const created = await createSticky(studentSock, "el-4");

    const [ack] = await studentSock.send("element.delete", { id: "el-4" });
    expect(ack).toEqual({ ok: true, rev: created.rev + 1 });
    expect(teacherSock.payloads("element.deleted")).toEqual([{ id: "el-4", rev: created.rev + 1 }]);

    const rows = await store.query<{ deleted: boolean; rev: number }>(
      "SELECT deleted, rev FROM elements WHERE id = $1",
      ["el-4"],
    );
    expect(rows[0]).toMatchObject({ deleted: true, rev: created.rev + 1 });

    const late = await open(STUDENT2, "conn-late");
    const delta = await joinSocket(late, created.rev);
    expect(delta.mode).toBe("delta");
    expect(delta.elements).toEqual([expect.objectContaining({ id: "el-4", deleted: true })]);
  });

  it("lets a student delete another student's element", async () => {
    await joinSocket(studentSock);
    await joinSocket(student2Sock);
    await createSticky(studentSock, "el-5");
    const [ack] = await student2Sock.send("element.delete", { id: "el-5" });
    expect(ack).toMatchObject({ ok: true });
  });
});

describe("mutation hot path", () => {
  it("rejects a duplicate id in a batch with conflict without bumping rev or broadcasting", async () => {
    await joinSocket(teacherSock);
    await joinSocket(studentSock);
    await createSticky(studentSock, "el-dup");
    const revBefore = await boardRev();

    const [again] = await studentSock.send("element.create", { element: sticky("el-dup", STUDENT.id) });
    expect(again).toEqual({ ok: false, error: "conflict" });
    expect(await boardRev()).toBe(revBefore);
    expect(studentSock.payloads("element.created", "emitted")).toHaveLength(1);
  });

  it("returns not_found for a deleted tombstone without bumping rev", async () => {
    await joinSocket(teacherSock);
    await joinSocket(studentSock);
    await createSticky(studentSock, "el-tomb");
    await studentSock.send("element.delete", { id: "el-tomb" });
    const revBefore = await boardRev();

    const [update] = await studentSock.send("element.update", { id: "el-tomb", patch: { x: 10 }, baseVersion: 2 });
    expect(update).toEqual({ ok: false, error: "not_found" });
    const [remove] = await studentSock.send("element.delete", { id: "el-tomb" });
    expect(remove).toEqual({ ok: false, error: "not_found" });
    expect(await boardRev()).toBe(revBefore);
  });

  it("keeps the socket in one role room and moves it on a re-join with a new role", async () => {
    await joinSocket(studentSock);
    expect(studentSock.rooms.has(`board:${BOARD}:role:student`)).toBe(true);
    expect(studentSock.rooms.has(`board:${BOARD}:role:teacher`)).toBe(false);

    await store.query("UPDATE board_members SET role = 'teacher' WHERE board_id = $1 AND user_id = $2", [BOARD, STUDENT.id]);
    const promoted = await joinSocket(studentSock);
    expect(promoted.role).toBe("teacher");
    expect(studentSock.rooms.has(`board:${BOARD}:role:teacher`)).toBe(true);
    expect(studentSock.rooms.has(`board:${BOARD}:role:student`)).toBe(false);

    await studentSock.send("board.leave", {});
    expect(studentSock.rooms.size).toBe(0);
  });

  it("delivers an element update to the sender and to every peer in the board", async () => {
    await joinSocket(teacherSock);
    await joinSocket(studentSock);
    await joinSocket(student2Sock);
    await createSticky(studentSock, "el-fanout");
    const [ack] = await studentSock.send("element.update", { id: "el-fanout", patch: { x: 24 }, baseVersion: 1 });
    expect(ack).toMatchObject({ ok: true, rev: 2 });
    expect(teacherSock.payloads("element.updated")).toHaveLength(1);
    expect(student2Sock.payloads("element.updated")).toHaveLength(1);
    expect(studentSock.payloads("element.updated", "emitted")).toHaveLength(1);
    expect(studentSock.payloads("element.updated", "received")).toHaveLength(0);
  });
});

describe("role freshness", () => {
  it("re-reads board_members on every mutation, so a removed student loses write access", async () => {
    await joinSocket(studentSock);
    await createSticky(studentSock, "el-6");

    await store.query("DELETE FROM board_members WHERE board_id = $1 AND user_id = $2", [BOARD, STUDENT.id]);

    const [create] = await studentSock.send("element.create", { element: sticky("el-7", STUDENT.id) });
    expect(create).toEqual({ ok: false, error: "forbidden" });
    const [update] = await studentSock.send("element.update", { id: "el-6", patch: { x: 16 }, baseVersion: 1 });
    expect(update).toEqual({ ok: false, error: "forbidden" });
    const [remove] = await studentSock.send("element.delete", { id: "el-6" });
    expect(remove).toEqual({ ok: false, error: "forbidden" });
  });
});

describe("widgets", () => {
  async function quiz(): Promise<Element> {
    const [ack] = await studentSock.send("element.create", {
      element: createElement("quiz", {
        id: "el-quiz",
        boardId: BOARD,
        createdBy: STUDENT.id,
        x: 0,
        y: 0,
        data: {
          title: "Present simple",
          questions: [
            { id: "q1", prompt: "She ___ tea.", choices: ["drinks", "drink"], correctIndex: 0 },
            { id: "q2", prompt: "They ___ tea.", choices: ["drinks", "drink"], correctIndex: 1 },
          ],
        },
      }),
    });
    expect(ack).toMatchObject({ ok: true });
    return (ack as MutOk).element as Element;
  }

  it("forbids widget.control for a student", async () => {
    await joinSocket(student2Sock);
    await joinSocket(studentSock);
    await quiz();
    const [ack] = await student2Sock.send("widget.control", { elementId: "el-quiz", action: { type: "quiz.reset" } });
    expect(ack).toEqual({ ok: false, error: "forbidden" });
  });

  it("lets the teacher answer like a student, without counting toward the class aggregate", async () => {
    await joinSocket(teacherSock);
    await joinSocket(studentSock);
    await joinSocket(student2Sock);
    await quiz();

    const [ack] = await teacherSock.send("widget.respond", {
      elementId: "el-quiz",
      response: { kind: "quiz", answers: [{ questionId: "q1", choiceIndex: 0 }] },
    });
    expect(ack).toMatchObject({ ok: true, verdict: { score: 1, maxScore: 2 } });

    const aggregates = student2Sock.payloads("widget.aggregate") as { aggregate: Record<string, unknown> }[];
    expect(aggregates.at(-1)?.aggregate).toMatchObject({ responded: 0, expected: 2, avgScore: 0 });
  });

  it("broadcasts the element on control and the aggregate on respond", async () => {
    await joinSocket(teacherSock);
    await joinSocket(studentSock);
    await joinSocket(student2Sock);
    await quiz();

    const [next] = await teacherSock.send("widget.control", { elementId: "el-quiz", action: { type: "quiz.next" } });
    expect(next).toMatchObject({ ok: true });
    const broadcast = student2Sock.payloads("element.updated")[0] as { element: Element };
    expect(broadcast.element).toMatchObject({ id: "el-quiz", kind: "quiz", data: { currentIndex: 1 } });
    expect(teacherSock.payloads("element.updated", "emitted")).toEqual([broadcast]);

    const [respond] = await student2Sock.send("widget.respond", {
      elementId: "el-quiz",
      response: { kind: "quiz", answers: [{ questionId: "q1", choiceIndex: 0 }] },
    });
    expect(respond).toMatchObject({ ok: true });

    const aggregates = teacherSock.payloads("widget.aggregate") as { aggregate: Record<string, unknown> }[];
    expect(aggregates).toHaveLength(1);
    expect(aggregates[0]?.aggregate).toMatchObject({
      elementId: "el-quiz",
      round: 0,
      responded: 1,
      expected: 2,
      // One of two questions answered correctly: avgScore 1 of maxScore 2, so nobody scored full marks.
      avgScore: 1,
      maxScore: 2,
      correctCount: 0,
    });
  });

  it("checks matching pairs immediately for a student and broadcasts each attempt", async () => {
    await joinSocket(teacherSock);
    await joinSocket(studentSock);
    const [created] = await teacherSock.send("element.create", {
      element: createElement("matching", {
        id: "el-match-live",
        boardId: BOARD,
        createdBy: TEACHER.id,
        x: 0,
        y: 0,
        data: {
          title: "Pairs",
          phase: "running",
          round: 0,
          leftOrder: [0, 1, 2],
          rightOrder: [2, 1, 0],
          pairs: [
            { id: "p1", left: "go", right: "went" },
            { id: "p2", left: "see", right: "saw" },
            { id: "p3", left: "eat", right: "ate" },
          ],
        },
      }),
    });
    expect(created).toMatchObject({ ok: true });

    const [right] = await studentSock.send("widget.control", {
      elementId: "el-match-live",
      action: { type: "matching.attempt", leftId: "p1", rightId: "p1" },
    });
    expect(right).toMatchObject({ ok: true, element: { data: { resolved: ["p1"] } } });
    expect(teacherSock.payloads("element.updated").at(-1)).toMatchObject({
      element: { data: { resolved: ["p1"] } },
    });

    const [wrong] = await studentSock.send("widget.control", {
      elementId: "el-match-live",
      action: { type: "matching.attempt", leftId: "p2", rightId: "p3" },
    });
    expect(wrong).toMatchObject({
      ok: true,
      element: { data: { resolved: ["p1"], lastAttempt: { leftId: "p2", rightId: "p3", correct: false } } },
    });

    // A solved pair cannot be attempted again, and structural controls stay teacher-only.
    const [repeat] = await studentSock.send("widget.control", {
      elementId: "el-match-live",
      action: { type: "matching.attempt", leftId: "p1", rightId: "p1" },
    });
    expect(repeat).toEqual({ ok: false, error: "conflict" });
    const [shuffle] = await studentSock.send("widget.control", {
      elementId: "el-match-live",
      action: { type: "matching.shuffle" },
    });
    expect(shuffle).toEqual({ ok: false, error: "forbidden" });
  });

  it("lets a student advance the quiz to the next question, moving the teacher's arrows with it", async () => {
    await joinSocket(teacherSock);
    await joinSocket(studentSock);
    const [created] = await teacherSock.send("element.create", {
      element: createElement("quiz", {
        id: "el-quiz-student-next",
        boardId: BOARD,
        createdBy: TEACHER.id,
        x: 0,
        y: 0,
        data: {
          title: "Quiz",
          phase: "running",
          currentIndex: 0,
          questions: [
            { id: "q1", prompt: "One", choices: ["a", "b"], correctIndex: 0 },
            { id: "q2", prompt: "Two", choices: ["a", "b"], correctIndex: 1 },
          ],
        },
      }),
    });
    expect(created).toMatchObject({ ok: true });

    const [next] = await studentSock.send("widget.control", {
      elementId: "el-quiz-student-next",
      action: { type: "quiz.next" },
    });
    expect(next).toMatchObject({ ok: true, element: { data: { currentIndex: 1 } } });
    expect(teacherSock.payloads("element.updated").at(-1)).toMatchObject({
      element: { data: { currentIndex: 1 } },
    });

    // Prev stays a teacher-only control.
    const [prev] = await studentSock.send("widget.control", {
      elementId: "el-quiz-student-next",
      action: { type: "quiz.prev" },
    });
    expect(prev).toEqual({ ok: false, error: "forbidden" });
  });

  it("acks validation_error for an unknown widget payload", async () => {
    await joinSocket(studentSock);
    const [control] = await studentSock.send("widget.control", { elementId: "el-quiz", action: {} });
    expect(control).toEqual({ ok: false, error: "validation_error" });
    const [respond] = await studentSock.send("widget.respond", {
      elementId: "el-quiz",
      response: { kind: "wheel", answers: [] },
    });
    expect(respond).toEqual({ ok: false, error: "validation_error" });
  });

  it("rejects malformed widget data on create without broadcasting", async () => {
    await joinSocket(teacherSock);
    await joinSocket(studentSock);

    for (const element of [
      createElement("quiz", { id: "el-bad-quiz", boardId: BOARD, createdBy: STUDENT.id, x: 0, y: 0, data: { questions: null } }),
      createElement("matching", { id: "el-bad-pairs", boardId: BOARD, createdBy: STUDENT.id, x: 0, y: 0, data: { pairs: "x" } }),
    ]) {
      const [ack] = await studentSock.send("element.create", { element });
      expect(ack).toEqual({ ok: false, error: "validation_error" });
    }
    expect(studentSock.payloads("element.created", "emitted")).toEqual([]);
    expect(teacherSock.payloads("element.created")).toEqual([]);
  });

  it("rejects a patch that breaks the merged widget data", async () => {
    await joinSocket(teacherSock);
    await joinSocket(studentSock);
    const created = await quiz();

    const [broken] = await teacherSock.send("element.update", {
      id: "el-quiz",
      patch: { data: { questions: null } },
      baseVersion: created.version,
    });
    expect(broken).toEqual({ ok: false, error: "validation_error" });

    const [outOfRange] = await teacherSock.send("element.update", {
      id: "el-quiz",
      patch: { data: { questions: [{ id: "q1", prompt: "She ___ tea.", choices: ["drinks", "drink"], correctIndex: 9 }] } },
      baseVersion: created.version,
    });
    expect(outOfRange).toEqual({ ok: false, error: "validation_error" });
    expect(teacherSock.payloads("element.updated")).toEqual([]);

    // A title-only patch still merges over the stored arrays.
    const [renamed] = await teacherSock.send("element.update", {
      id: "el-quiz",
      patch: { data: { title: "Present simple (revised)" } },
      baseVersion: created.version,
    });
    expect(renamed).toMatchObject({ ok: true });
    expect(studentSock.payloads("element.updated")).toHaveLength(1);
  });

  it("broadcasts a fresh aggregate whenever a control resets responses", async () => {
    await joinSocket(teacherSock);
    await joinSocket(studentSock);
    await joinSocket(student2Sock);
    await quiz();

    await student2Sock.send("widget.respond", {
      elementId: "el-quiz",
      response: { kind: "quiz", answers: [{ questionId: "q1", choiceIndex: 0 }] },
    });
    const before = teacherSock.payloads("widget.aggregate").length;
    expect(before).toBe(1);

    // Not one of the old hard-coded action names, but it drops every stored answer.
    const [ack] = await teacherSock.send("widget.control", {
      elementId: "el-quiz",
      action: {
        type: "quiz.setQuestions",
        questions: [{ id: "q9", prompt: "It ___ here.", choices: ["rains", "rain"], correctIndex: 0 }],
      },
    });
    expect(ack).toMatchObject({ ok: true });
    const afterReset = student2Sock.payloads("widget.aggregate");
    expect(afterReset).toHaveLength(1);
    expect(afterReset[0]).toMatchObject({
      aggregate: { elementId: "el-quiz", responded: 0, maxScore: 1 },
    });

    // A control that keeps the answers must not re-broadcast an aggregate.
    await teacherSock.send("widget.control", { elementId: "el-quiz", action: { type: "quiz.next" } });
    expect(student2Sock.payloads("widget.aggregate")).toHaveLength(1);
  });
});

describe("board rejoin", () => {
  it("acks a delta from the current rev instead of re-sending every element", async () => {
    await joinSocket(teacherSock);
    await joinSocket(studentSock);
    const created = await createSticky(studentSock, "el-rejoin");

    const ack = await joinSocket(studentSock);
    expect(ack).toMatchObject({ mode: "delta", rev: created.rev, elements: [] });
  });

  it("does not add a second presence entry or re-announce the peer", async () => {
    await joinSocket(teacherSock);
    await joinSocket(studentSock);
    const announcements = teacherSock.payloads("presence.join").length;
    expect(announcements).toBe(1);

    await joinSocket(studentSock);

    expect(await presence.forUserId(STUDENT.id)).toHaveLength(1);
    expect((await presence.list(BOARD)).map((entry) => entry.connectionId)).toEqual([teacherSock.id, studentSock.id]);
    expect(teacherSock.payloads("presence.join")).toHaveLength(announcements);
    expect(studentSock.payloads("presence.join", "emitted")).toHaveLength(1);
  });
});

describe("presence", () => {
  it("relays cursor.move to peers but never echoes it to the sender", async () => {
    await joinSocket(studentSock);
    await joinSocket(student2Sock);

    await student2Sock.send("cursor.move", { x: 120, y: -48 });

    expect(studentSock.payloads("presence.cursor")).toEqual([
      { connectionId: student2Sock.id, userId: STUDENT2.id, x: 120, y: -48 },
    ]);
    expect(student2Sock.payloads("presence.cursor")).toEqual([]);
    expect(student2Sock.payloads("presence.cursor", "emitted")).toEqual([]);
    expect(await presence.get(student2Sock.id)).toMatchObject({ x: 120, y: -48 });
  });

  it("relays a live drawing preview to peers and clears it when the drawer leaves", async () => {
    await joinSocket(teacherSock);
    await joinSocket(studentSock);

    const stroke = {
      kind: "freehand",
      points: [0, 0, 10, 4, 20, 8],
      stroke: "#111827",
      strokeWidth: 2,
      strokeDash: "dashed",
    };
    await teacherSock.send("draw.preview", stroke);
    expect(studentSock.payloads("presence.draw")).toEqual([
      { connectionId: teacherSock.id, userId: TEACHER.id, preview: stroke },
    ]);
    expect(teacherSock.payloads("presence.draw", "emitted")).toEqual([]);

    expect((studentSock.payloads("presence.draw")[0] as { preview: { strokeDash: string } }).preview.strokeDash).toBe(
      "dashed",
    );

    // A malformed preview does not reach peers or wipe their overlays.
    await teacherSock.send("draw.preview", { kind: "freehand", points: ["x"], stroke: "#111827", strokeWidth: 2 });
    expect(studentSock.payloads("presence.draw")).toHaveLength(1);

    await teacherSock.send("draw.preview", null);
    expect(studentSock.payloads("presence.draw").at(-1)).toEqual({
      connectionId: teacherSock.id,
      userId: TEACHER.id,
      preview: null,
    });

    // Leaving the board clears any in-flight stroke as well.
    await teacherSock.send("board.leave", {});
    const cleared = studentSock.payloads("presence.draw").at(-1) as { preview: unknown };
    expect(cleared.preview).toBeNull();
  });

  it("relays selection.set with cleaned ids", async () => {
    await joinSocket(studentSock);
    await joinSocket(student2Sock);

    await student2Sock.send("selection.set", { elementIds: ["el-a", 7, "el-b"] });

    expect(studentSock.payloads("presence.selection")).toEqual([
      { connectionId: student2Sock.id, userId: STUDENT2.id, elementIds: ["el-a", "el-b"] },
    ]);
    expect((await presence.get(student2Sock.id))?.elementIds).toEqual(["el-a", "el-b"]);
  });

  it("drops awareness events from a socket that never joined", async () => {
    await joinSocket(studentSock);
    await student2Sock.send("cursor.move", { x: 1, y: 2 });
    expect(studentSock.payloads("presence.cursor")).toEqual([]);
    expect(await presence.get(student2Sock.id)).toBeUndefined();
    expect((await presence.list(BOARD)).map((entry) => entry.connectionId)).toEqual([studentSock.id]);
  });

  it("announces existing peers to the joiner and the joiner to the room", async () => {
    await joinSocket(teacherSock);
    await joinSocket(studentSock);

    // The joiner learns about existing peers through a self emit.
    expect(studentSock.payloads("presence.join", "emitted")).toEqual([
      { connectionId: teacherSock.id, userId: TEACHER.id, name: TEACHER.name, avatarUrl: null, color: expect.any(String) },
    ]);
    expect(teacherSock.payloads("presence.join")).toEqual([
      { connectionId: studentSock.id, userId: STUDENT.id, name: STUDENT.name, avatarUrl: null, color: expect.any(String) },
    ]);
    expect((await presence.list(BOARD)).map((entry) => entry.connectionId)).toEqual([teacherSock.id, studentSock.id]);
  });

  it("removes presence and tells the room on board.leave", async () => {
    await joinSocket(studentSock);
    await joinSocket(student2Sock);

    await student2Sock.send("board.leave", {});

    expect(studentSock.payloads("presence.leave")).toEqual([{ connectionId: student2Sock.id }]);
    expect(await presence.get(student2Sock.id)).toBeUndefined();
    expect(student2Sock.rooms.size).toBe(0);
    expect(student2Sock.data.boardId).toBeUndefined();
  });

  it("removes presence and tells the room on disconnect", async () => {
    await joinSocket(studentSock);
    await joinSocket(student2Sock);

    await student2Sock.send("disconnect", "transport close");

    expect(studentSock.payloads("presence.leave")).toEqual([{ connectionId: student2Sock.id }]);
    expect(await presence.get(student2Sock.id)).toBeUndefined();
  });

  it("keeps one presence entry per connection for the same user", async () => {
    const tabOne = await open(STUDENT, "conn-student-1");
    const tabTwo = await open(STUDENT, "conn-student-2");
    await joinSocket(tabOne);
    await joinSocket(tabTwo);

    expect((await presence.forUserId(STUDENT.id)).map((entry) => entry.connectionId)).toEqual(["conn-student-1", "conn-student-2"]);

    await tabOne.send("disconnect", "transport close");
    expect((await presence.forUserId(STUDENT.id)).map((entry) => entry.connectionId)).toEqual(["conn-student-2"]);
  });
});

describe("element groups and group locks", () => {
  it("creates grouped elements, patches groupId and clears it to ungroup", async () => {
    await joinSocket(teacherSock);
    await joinSocket(studentSock);
    const a = { ...sticky("el-ga", TEACHER.id), groupId: "grp-1" };
    const b = { ...sticky("el-gb", TEACHER.id, 240, 0), groupId: "grp-1" };
    const [createdA] = await teacherSock.send("element.create", { element: a });
    const [createdB] = await teacherSock.send("element.create", { element: b });
    expect(createdA).toMatchObject({ ok: true, element: { id: "el-ga", groupId: "grp-1" } });
    expect(createdB).toMatchObject({ ok: true, element: { id: "el-gb", groupId: "grp-1" } });

    const [regrouped] = await teacherSock.send("element.update", {
      id: "el-gb",
      patch: { groupId: "grp-2" },
      baseVersion: 1,
    });
    expect(regrouped).toMatchObject({ ok: true, element: { id: "el-gb", groupId: "grp-2" } });
    const studentBroadcast = studentSock.payloads("element.updated").at(-1) as { element: Element };
    expect(studentBroadcast.element.groupId).toBe("grp-2");

    const [ungrouped] = await teacherSock.send("element.update", {
      id: "el-ga",
      patch: { groupId: null },
      baseVersion: 1,
    });
    expect(ungrouped).toMatchObject({ ok: true, element: { id: "el-ga" } });
    expect((ungrouped as MutOk).element?.groupId).toBeUndefined();
  });

  it("rejects a malformed groupId on create and patch", async () => {
    await joinSocket(studentSock);
    const [badCreate] = await studentSock.send("element.create", {
      element: { ...sticky("el-bad-group", STUDENT.id), groupId: "has space" },
    });
    expect(badCreate).toEqual({ ok: false, error: "validation_error" });

    await createSticky(studentSock, "el-bad-patch");
    const [badPatch] = await studentSock.send("element.update", {
      id: "el-bad-patch",
      patch: { groupId: "__proto__" },
      baseVersion: 1,
    });
    expect(badPatch).toEqual({ ok: false, error: "validation_error" });
  });

  it("locks a whole group: students get only the lock flag, no content, and cannot edit or drive widgets", async () => {
    await joinSocket(teacherSock);
    await joinSocket(studentSock);
    const [createdSticky] = await teacherSock.send("element.create", {
      element: {
        ...createElement("sticky", { id: "el-gs", boardId: BOARD, createdBy: TEACHER.id, x: 0, y: 0, data: { text: "secret", color: "yellow" } }),
        groupId: "grp-lock",
      },
    });
    expect(createdSticky).toMatchObject({ ok: true });
    const [createdShape] = await teacherSock.send("element.create", {
      element: {
        ...createElement("shape", {
          id: "el-gp",
          boardId: BOARD,
          createdBy: TEACHER.id,
          x: 200,
          y: 0,
          w: 160,
          h: 80,
          data: { shape: "ellipse", fill: "#ffffff", stroke: "#111827", strokeWidth: 2, radius: 12 },
        }),
        groupId: "grp-lock",
      },
    });
    expect(createdShape).toMatchObject({ ok: true });
    const [createdArrow] = await teacherSock.send("element.create", {
      element: {
        ...createElement("arrow", {
          id: "el-ga2",
          boardId: BOARD,
          createdBy: TEACHER.id,
          x: 0,
          y: 220,
          data: { points: [0, 0, 80, 40], stroke: "#111827", strokeWidth: 2, arrowhead: "end" },
        }),
        groupId: "grp-lock",
      },
    });
    expect(createdArrow).toMatchObject({ ok: true });

    for (const id of ["el-gs", "el-gp", "el-ga2"]) {
      const [locked] = await teacherSock.send("element.update", {
        id,
        patch: { data: { locked: true } },
        baseVersion: 1,
      });
      expect(locked).toMatchObject({ ok: true });
    }

    const updates = studentSock.payloads("element.updated") as { element: Element }[];
    const stickyView = updates.find((entry) => entry.element.id === "el-gs")?.element;
    expect(stickyView?.data).toEqual({ locked: true });
    const shapeView = updates.find((entry) => entry.element.id === "el-gp")?.element;
    expect(shapeView?.data).toEqual({ locked: true });
    const arrowView = updates.find((entry) => entry.element.id === "el-ga2")?.element;
    expect(arrowView?.data).toEqual({ locked: true });

    // Students see the group id on every member and cannot edit, delete or group them.
    expect(stickyView?.groupId).toBe("grp-lock");
    const [edit] = await studentSock.send("element.update", {
      id: "el-gs",
      patch: { data: { text: "hacked" } },
      baseVersion: 2,
    });
    expect(edit).toEqual({ ok: false, error: "forbidden" });
    const [regroup] = await studentSock.send("element.update", {
      id: "el-gs",
      patch: { groupId: null },
      baseVersion: 2,
    });
    expect(regroup).toEqual({ ok: false, error: "forbidden" });
    const [remove] = await studentSock.send("element.delete", { id: "el-gs" });
    expect(remove).toEqual({ ok: false, error: "forbidden" });

    // The teacher still gets the full data and the group id back.
    const fullShape = teacherSock.payloads("element.updated", "emitted").find(
      (payload) => (payload as { element: Element }).element.id === "el-gp",
    ) as { element: Element };
    expect(fullShape.element.data).toMatchObject({ shape: "ellipse", fill: "#ffffff", locked: true });
  });

  it("refuses widget controls and responses on a locked widget for students", async () => {
    await joinSocket(teacherSock);
    await joinSocket(studentSock);
    const timer = createElement("timer", { id: "el-gtimer", boardId: BOARD, createdBy: TEACHER.id, x: 0, y: 0 });
    const [created] = await teacherSock.send("element.create", { element: timer });
    expect(created).toMatchObject({ ok: true });
    await teacherSock.send("element.update", { id: "el-gtimer", patch: { data: { locked: true } }, baseVersion: 1 });

    const [control] = await studentSock.send("widget.control", { elementId: "el-gtimer", action: { type: "timer.start" } });
    expect(control).toEqual({ ok: false, error: "forbidden" });
  });

  it("enforces three-level visibility: teacher-only stays editable by teacher, locked blocks everyone until teacher unlocks", async () => {
    await joinSocket(teacherSock);
    await joinSocket(studentSock);
    const timer = createElement("timer", { id: "el-vis-timer", boardId: BOARD, createdBy: TEACHER.id, x: 0, y: 0 });
    await teacherSock.send("element.create", { element: timer });

    // Level 2 ("teacher"): teacher can control widget, student gets redacted stub and is forbidden.
    const [teacherOnly] = await teacherSock.send("element.update", {
      id: "el-vis-timer",
      patch: { data: { visibility: "teacher" } },
      baseVersion: 1,
    });
    expect(teacherOnly).toMatchObject({ ok: true });
    expect((studentSock.payloads("element.updated").at(-1) as { element: Element }).element.data).toEqual({ locked: true });
    const [tStart] = await teacherSock.send("widget.control", { elementId: "el-vis-timer", action: { type: "timer.start" } });
    expect(tStart).toMatchObject({ ok: true });
    const [sStart] = await studentSock.send("widget.control", { elementId: "el-vis-timer", action: { type: "timer.start" } });
    expect(sStart).toEqual({ ok: false, error: "forbidden" });

    // Level 3 ("locked"): even the teacher cannot control, move, edit or delete until unlocked.
    const [lockedAll] = await teacherSock.send("element.update", {
      id: "el-vis-timer",
      patch: { data: { visibility: "locked" } },
      baseVersion: 3,
    });
    expect(lockedAll).toMatchObject({ ok: true });
    expect((studentSock.payloads("element.updated").at(-1) as { element: Element }).element.data).toEqual({ locked: true });
    expect(await teacherSock.send("widget.control", { elementId: "el-vis-timer", action: { type: "timer.pause" } })).toEqual([
      { ok: false, error: "forbidden" },
    ]);
    expect(await teacherSock.send("element.update", { id: "el-vis-timer", patch: { x: 100 }, baseVersion: 4 })).toEqual([
      { ok: false, error: "forbidden" },
    ]);
    expect(await teacherSock.send("element.delete", { id: "el-vis-timer" })).toEqual([{ ok: false, error: "forbidden" }]);

    // Teacher can unlock back to "everyone", restoring full control.
    const [unlocked] = await teacherSock.send("element.update", {
      id: "el-vis-timer",
      patch: { data: { visibility: "everyone" } },
      baseVersion: 4,
    });
    expect(unlocked).toMatchObject({ ok: true });
    expect(await teacherSock.send("widget.control", { elementId: "el-vis-timer", action: { type: "timer.pause" } })).toMatchObject([
      { ok: true },
    ]);
  });

  it("blocks moving, resizing and deleting a position-locked (pinned) element while still allowing content and widget actions", async () => {
    await joinSocket(teacherSock);
    await joinSocket(studentSock);
    await teacherSock.send("element.create", {
      element: createElement("sticky", { id: "el-pin-sticky", boardId: BOARD, createdBy: TEACHER.id, x: 10, y: 20 }),
    });
    await teacherSock.send("element.create", {
      element: createElement("text", { id: "el-pin-text", boardId: BOARD, createdBy: TEACHER.id, x: 10, y: 250 }),
    });

    // Students cannot pin elements.
    expect(
      await studentSock.send("element.update", { id: "el-pin-sticky", patch: { data: { pinned: true } }, baseVersion: 1 }),
    ).toEqual([{ ok: false, error: "forbidden" }]);

    // Teacher pins both elements.
    expect(
      await teacherSock.send("element.update", { id: "el-pin-sticky", patch: { data: { pinned: true } }, baseVersion: 1 }),
    ).toMatchObject([{ ok: true }]);
    expect(
      await teacherSock.send("element.update", { id: "el-pin-text", patch: { data: { pinned: true } }, baseVersion: 1 }),
    ).toMatchObject([{ ok: true }]);

    // Neither teacher nor student can move, resize, or delete a pinned element.
    expect(await teacherSock.send("element.update", { id: "el-pin-sticky", patch: { x: 99 }, baseVersion: 2 })).toEqual([
      { ok: false, error: "forbidden" },
    ]);
    expect(await studentSock.send("element.update", { id: "el-pin-sticky", patch: { w: 300 }, baseVersion: 2 })).toEqual([
      { ok: false, error: "forbidden" },
    ]);
    expect(await teacherSock.send("element.delete", { id: "el-pin-sticky" })).toEqual([{ ok: false, error: "forbidden" }]);

    // Editing sticky text and auto-sizing text element height/width with text still succeed while pinned.
    expect(
      await studentSock.send("element.update", { id: "el-pin-sticky", patch: { data: { text: "noted" } }, baseVersion: 2 }),
    ).toMatchObject([{ ok: true }]);
    expect(
      await teacherSock.send("element.update", {
        id: "el-pin-text",
        patch: { w: 120, h: 66, data: { text: "hello\nworld" } },
        baseVersion: 2,
      }),
    ).toMatchObject([{ ok: true }]);

    // Unpinning allows moving and deleting again.
    expect(
      await teacherSock.send("element.update", { id: "el-pin-sticky", patch: { data: { pinned: false } }, baseVersion: 3 }),
    ).toMatchObject([{ ok: true }]);
    expect(await teacherSock.send("element.update", { id: "el-pin-sticky", patch: { x: 99 }, baseVersion: 4 })).toMatchObject([
      { ok: true },
    ]);
    expect(await teacherSock.send("element.delete", { id: "el-pin-sticky" })).toMatchObject([{ ok: true }]);
  });

  it("creates, updates and validates table elements over socket", async () => {
    await joinSocket(teacherSock);
    const tableData = createTableData(2, 3);
    const table = createElement("table", {
      id: "el-table-1",
      boardId: BOARD,
      createdBy: TEACHER.id,
      x: 20,
      y: 30,
      data: tableData as unknown as Record<string, unknown>,
    });
    const [createAck] = (await teacherSock.send("element.create", { element: table })) as [{ ok: boolean; element?: { version: number; data: { cells: { text: string }[][] } } }];
    expect(createAck.ok).toBe(true);

    // Mismatched merge update is rejected with validation_error.
    expect(
      await teacherSock.send("element.update", {
        id: "el-table-1",
        patch: { data: { rows: 4 } },
        baseVersion: 1,
      }),
    ).toEqual([{ ok: false, error: "validation_error" }]);

    // Valid cell update succeeds and normalizes hex fill colour.
    const nextCells = tableData.cells.map((row, r) =>
      row.map((cell, c) => (r === 0 && c === 1 ? { text: "Header", fill: "#FDE68A" } : cell)),
    );
    const [okAck] = (await teacherSock.send("element.update", {
      id: "el-table-1",
      patch: { data: { cells: nextCells } },
      baseVersion: 1,
    })) as [{ ok: boolean; element?: { data: { cells: { text: string; fill?: string }[][] } } }];
    expect(okAck.ok).toBe(true);
    expect(okAck.element?.data.cells[0]?.[1]).toEqual({ text: "Header", fill: "#fde68a" });
  });
});

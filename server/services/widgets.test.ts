// Response payloads arrive straight from HTTP or the socket, so the service has to reject anything that
// would make scoring throw: malformed arrays, oversized payloads, impossible indices.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createElement } from "../../shared/elements";
import type { Element, ElementKind, Id, WidgetResponsePayload } from "../../shared/types";
import type * as ElementsDb from "../db/elements";
import type * as DbModule from "../db/index";
import { createTestSchema, type TestSchema } from "../db/testHelpers";
import type * as WidgetResponsesDb from "../db/widgetResponses";
import type * as Elements from "./elements";
import type * as Widgets from "./widgets";

const BOARD = "board-widgets";
const TEACHER: Id = "user-teacher";
const STUDENT: Id = "user-student";

const QUIZ_ID = "el-quiz";
const MATCHING_ID = "el-matching";
const SCRAMBLE_ID = "el-scramble";
const FILL_GAPS_ID = "el-fillGaps";

let schema: TestSchema;
let store: typeof DbModule;
let elementsDb: typeof ElementsDb;
let responsesDb: typeof WidgetResponsesDb;
let elements: typeof Elements;
let widgets: typeof Widgets;

function widget<K extends ElementKind>(kind: K, id: Id, data: Record<string, unknown>): Element {
  return createElement(kind, { id, boardId: BOARD, createdBy: TEACHER, x: 0, y: 0, now: 1, data }) as Element;
}

function respond(payload: WidgetResponsePayload, elementId: Id) {
  return widgets.submitWidgetResponse({
    userId: STUDENT,
    boardId: BOARD,
    elementId,
    response: payload,
  });
}

async function storedResponses(): Promise<number> {
  const rows = await store.query<{ total: string }>("SELECT COUNT(*) AS total FROM widget_responses");
  return Number(rows[0]?.total ?? 0);
}

beforeAll(async () => {
  schema = await createTestSchema("widgets");
  process.env["NODE_ENV"] = "test";

  // Dynamic imports: the pool reads DATABASE_URL when server/lib/config.ts is first evaluated.
  store = await import("../db/index");
  await store.applyMigrations();
  elementsDb = await import("../db/elements");
  responsesDb = await import("../db/widgetResponses");
  elements = await import("./elements");
  widgets = await import("./widgets");

  const now = Date.now();
  await store.query("INSERT INTO users (id, email, name, password_hash, created_at) VALUES ($1, $2, $3, $4, $5)", [
    TEACHER,
    "teacher@example.com",
    "Ms. Rivera",
    "seed",
    now,
  ]);
  await store.query("INSERT INTO users (id, email, name, password_hash, created_at) VALUES ($1, $2, $3, $4, $5)", [
    STUDENT,
    "student@example.com",
    "Alex Chen",
    "seed",
    now,
  ]);
  await store.query(
    "INSERT INTO boards (id, title, owner_id, rev, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6)",
    [BOARD, "Present Simple", TEACHER, 0, now, now],
  );
  await store.query("INSERT INTO board_members (board_id, user_id, role, created_at) VALUES ($1, $2, $3, $4)", [
    BOARD,
    TEACHER,
    "teacher",
    now,
  ]);
  await store.query("INSERT INTO board_members (board_id, user_id, role, created_at) VALUES ($1, $2, $3, $4)", [
    BOARD,
    STUDENT,
    "student",
    now,
  ]);

  await elementsDb.insertElementRow(
    widget("quiz", QUIZ_ID, {
      title: "Present simple",
      phase: "running",
      currentIndex: 0,
      questions: [
        { id: "q1", prompt: "She ___ tea.", choices: ["drinks", "drink"], correctIndex: 0 },
        { id: "q2", prompt: "They ___ tea.", choices: ["drinks", "drink"], correctIndex: 1 },
        { id: "q3", prompt: "___ he play?", choices: ["Do", "Does", "Is"], correctIndex: 1 },
      ],
    }),
  );
  elementsDb.insertElementRow(
    widget("matching", MATCHING_ID, {
      title: "Match the halves",
      phase: "running",
      round: 1,
      leftOrder: [0, 1, 2],
      rightOrder: [2, 1, 0],
      pairs: [
        { id: "p1", left: "I play", right: "tennis." },
        { id: "p2", left: "She goes", right: "by bus." },
        { id: "p3", left: "They do not", right: "eat meat." },
      ],
    }),
  );
  await elementsDb.insertElementRow(
    widget("fill-gaps", FILL_GAPS_ID, { title: "Gaps", phase: "running", template: "She ___(goes) to school. They ___(play)." }),
  );
  await elementsDb.insertElementRow(
    widget("scramble", SCRAMBLE_ID, {
      title: "Word scramble",
      phase: "running",
      index: 0,
      items: [
        { id: "s1", mode: "scramble", prompt: "He TV watches", answer: "He watches TV" },
        { id: "s2", mode: "scramble", prompt: "she goes to school", answer: "she goes to school" },
      ],
    }),
  );
});

afterAll(async () => {
  await store.closeDb();
  await schema.cleanup();
});

beforeEach(async () => {
  await store.query("DELETE FROM widget_responses");
  // Fill-gaps controls persist on the element; start every test from the same blank state.
  await store.query("UPDATE elements SET data = $1::jsonb WHERE id = $2", [
    JSON.stringify({ title: "Gaps", phase: "running", template: "She ___(goes) to school. They ___(play)." }),
    FILL_GAPS_ID,
  ]);
});

describe("scoring a valid response", () => {
  it("scores a quiz against the stored key and aggregates it", async () => {
    const result = await respond(
      {
        kind: "quiz",
        answers: [
          { questionId: "q1", choiceIndex: 0 },
          { questionId: "q2", choiceIndex: 0 },
          { questionId: "q3", choiceIndex: 1 },
        ],
      },
      QUIZ_ID,
    );

    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;
    expect(result.aggregate).toMatchObject({
      elementId: QUIZ_ID,
      round: 0,
      responded: 1,
      expected: 1,
      avgScore: 2,
      maxScore: 3,
      correctCount: 0,
    });
    expect(await storedResponses()).toBe(1);
  });

  it("scores only the matching pairs that pair each side with itself", async () => {
    const result = await respond(
      {
        kind: "matching",
        matches: [
          { leftId: "p1", rightId: "p1" },
          { leftId: "p2", rightId: "p3" },
          { leftId: "p3", rightId: "p3" },
        ],
      },
      MATCHING_ID,
    );

    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;
    expect(result.aggregate).toMatchObject({ round: 1, avgScore: 2, maxScore: 3, correctCount: 0 });
  });

  it("scores fill-gaps blanks against the template answers and rejects malformed payloads", async () => {
    const ok = await respond(
      { kind: "fill-gaps", answers: [{ blankId: "b1", response: "goes" }, { blankId: "b2", response: "played" }] },
      FILL_GAPS_ID,
    );
    expect(ok).toMatchObject({ ok: true });
    if (ok.ok) expect(ok.aggregate).toMatchObject({ avgScore: 1, maxScore: 2, responded: 1 });

    for (const bad of [
      { kind: "fill-gaps", answers: null },
      { kind: "fill-gaps", answers: [{}] },
      { kind: "fill-gaps", answers: [{ blankId: "b1", response: 5 }] },
    ]) {
      expect(await respond(bad as unknown as WidgetResponsePayload, FILL_GAPS_ID)).toEqual({ ok: false, error: "validation_error" });
    }
  });

  it("scores scramble answers after normalising case and spacing", async () => {
    const result = await respond(
      {
        kind: "scramble",
        items: [
          { itemId: "s1", response: "  He watches TV " },
          { itemId: "s2", response: "nope" },
        ],
      },
      SCRAMBLE_ID,
    );

    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;
    expect(result.aggregate).toMatchObject({ avgScore: 1, maxScore: 2, correctCount: 0 });
  });
});

describe("malformed response payloads", () => {
  const cases: { name: string; elementId: Id; payload: unknown }[] = [
    { name: "answers is null", elementId: QUIZ_ID, payload: { kind: "quiz", answers: null } },
    { name: "answers is a string", elementId: QUIZ_ID, payload: { kind: "quiz", answers: "q1" } },
    { name: "answer without a question id", elementId: QUIZ_ID, payload: { kind: "quiz", answers: [{}] } },
    {
      name: "answer without a choice index",
      elementId: QUIZ_ID,
      payload: { kind: "quiz", answers: [{ questionId: "q1" }] },
    },
    {
      name: "choice index past the end of the question",
      elementId: QUIZ_ID,
      payload: { kind: "quiz", answers: [{ questionId: "q1", choiceIndex: 99 }] },
    },
    {
      name: "negative choice index",
      elementId: QUIZ_ID,
      payload: { kind: "quiz", answers: [{ questionId: "q1", choiceIndex: -1 }] },
    },
    {
      name: "fractional choice index",
      elementId: QUIZ_ID,
      payload: { kind: "quiz", answers: [{ questionId: "q1", choiceIndex: 1.5 }] },
    },
    { name: "matches is not an array", elementId: MATCHING_ID, payload: { kind: "matching", matches: "x" } },
    { name: "match without a right id", elementId: MATCHING_ID, payload: { kind: "matching", matches: [{ leftId: "p1" }] } },
    { name: "match is not an object", elementId: MATCHING_ID, payload: { kind: "matching", matches: ["p1"] } },
    { name: "items is not an array", elementId: SCRAMBLE_ID, payload: { kind: "scramble", items: {} } },
    { name: "item without a response", elementId: SCRAMBLE_ID, payload: { kind: "scramble", items: [{ itemId: "s1" }] } },
    {
      name: "non-string response",
      elementId: SCRAMBLE_ID,
      payload: { kind: "scramble", items: [{ itemId: "s1", response: 5 }] },
    },
  ];

  it.each(cases)("rejects $name with validation_error and stores nothing", async ({ elementId, payload }) => {
    const result = await respond(payload as WidgetResponsePayload, elementId);
    expect(result).toEqual({ ok: false, error: "validation_error" });
    expect(await storedResponses()).toBe(0);
  });

  it("rejects more entries than a response can hold", async () => {
    const answers = Array.from({ length: 501 }, () => ({ questionId: "q1", choiceIndex: 0 }));
    const result = await respond({ kind: "quiz", answers }, QUIZ_ID);
    expect(result).toEqual({ ok: false, error: "validation_error" });
    expect(await storedResponses()).toBe(0);
  });

  it("rejects a payload whose serialised size is over 64 KB", async () => {
    const longId = "q".repeat(200);
    const answers = Array.from({ length: 400 }, () => ({ questionId: longId, choiceIndex: 0 }));
    expect(Buffer.byteLength(JSON.stringify({ kind: "quiz", answers }), "utf8")).toBeGreaterThan(64 * 1024);

    const result = await respond({ kind: "quiz", answers }, QUIZ_ID);
    expect(result).toEqual({ ok: false, error: "validation_error" });
    expect(await storedResponses()).toBe(0);
  });
});

describe("response guards", () => {
  it("rejects a response whose kind does not match the element", async () => {
    const result = await respond({ kind: "matching", matches: [] }, QUIZ_ID);
    expect(result).toEqual({ ok: false, error: "validation_error" });
  });

  it("treats legacy idle phases as live but rejects responses after the answers are revealed", async () => {
    const legacy = {
      title: "Word scramble",
      phase: "idle",
      index: 0,
      items: [{ id: "s1", mode: "scramble", prompt: "He TV watches", answer: "He watches TV" }],
    };
    await store.query("UPDATE elements SET data = $1::jsonb WHERE id = $2", [JSON.stringify(legacy), SCRAMBLE_ID]);
    const live = await respond({ kind: "scramble", items: [{ itemId: "s1", response: "He watches TV" }] }, SCRAMBLE_ID);
    expect(live).toMatchObject({ ok: true });

    await store.query("UPDATE elements SET data = $1::jsonb WHERE id = $2", [
      JSON.stringify({ ...legacy, phase: "revealed" }),
      SCRAMBLE_ID,
    ]);
    const closed = await respond({ kind: "scramble", items: [{ itemId: "s1", response: "watches" }] }, SCRAMBLE_ID);
    expect(closed).toEqual({ ok: false, error: "conflict" });
  });

  it("merges concurrent fill-gaps edits instead of dropping the second writer", async () => {
    const [first, second] = await Promise.all([
      widgets.applyWidgetControl({
        userId: STUDENT,
        boardId: BOARD,
        elementId: FILL_GAPS_ID,
        action: { type: "fill-gaps.input", blankId: "b1", value: "goes" },
      }),
      widgets.applyWidgetControl({
        userId: TEACHER,
        boardId: BOARD,
        elementId: FILL_GAPS_ID,
        action: { type: "fill-gaps.input", blankId: "b2", value: "play" },
      }),
    ]);
    expect(first).toMatchObject({ ok: true });
    expect(second).toMatchObject({ ok: true });
    const stored = await elementsDb.findElement(FILL_GAPS_ID);
    expect(stored?.data).toMatchObject({ entries: { b1: "goes", b2: "play" } });
  });

  it("refuses to overwrite a newer row with a widget action computed from a stale read", async () => {
    const before = await elementsDb.findElement(FILL_GAPS_ID);
    if (!before) throw new Error("missing fill-gaps element");
    const landed = await widgets.applyWidgetControl({
      userId: TEACHER,
      boardId: BOARD,
      elementId: FILL_GAPS_ID,
      action: { type: "fill-gaps.input", blankId: "b1", value: "goes" },
    });
    expect(landed).toMatchObject({ ok: true });
    // The second action already read `before`, so its snapshot must not pass a CAS against the newer row.
    const stale = await elements.updateElementAsUser({
      userId: TEACHER,
      boardId: BOARD,
      id: FILL_GAPS_ID,
      patch: { data: { ...before.data, entries: { b2: "play" } } },
      baseVersion: before.version,
      viaWidgetAction: true,
    });
    expect(stale).toEqual({ ok: false, error: "conflict" });
    const stored = await elementsDb.findElement(FILL_GAPS_ID);
    expect(stored?.data).toMatchObject({ entries: { b1: "goes" } });
  });

  it("locks a checked fill-gaps blank until the widget is reset", async () => {
    const checked = await widgets.applyWidgetControl({
      userId: STUDENT,
      boardId: BOARD,
      elementId: FILL_GAPS_ID,
      action: { type: "fill-gaps.check", blankId: "b1", value: "goes" },
    });
    expect(checked).toMatchObject({ ok: true });

    const retype = await widgets.applyWidgetControl({
      userId: TEACHER,
      boardId: BOARD,
      elementId: FILL_GAPS_ID,
      action: { type: "fill-gaps.input", blankId: "b1", value: "went" },
    });
    expect(retype).toEqual({ ok: false, error: "conflict" });

    const reset = await widgets.applyWidgetControl({
      userId: TEACHER,
      boardId: BOARD,
      elementId: FILL_GAPS_ID,
      action: { type: "fill-gaps.reset" },
    });
    expect(reset).toMatchObject({ ok: true });

    const afterReset = await widgets.applyWidgetControl({
      userId: STUDENT,
      boardId: BOARD,
      elementId: FILL_GAPS_ID,
      action: { type: "fill-gaps.input", blankId: "b1", value: "went" },
    });
    expect(afterReset).toMatchObject({ ok: true });
  });

  it("allows several fill-gaps attempts per blank until the limit is reached", async () => {
    const configured = await widgets.applyWidgetControl({
      userId: TEACHER,
      boardId: BOARD,
      elementId: FILL_GAPS_ID,
      action: { type: "fill-gaps.setMaxAttempts", maxAttempts: 2 },
    });
    expect(configured).toMatchObject({ ok: true });

    const first = await widgets.applyWidgetControl({
      userId: STUDENT,
      boardId: BOARD,
      elementId: FILL_GAPS_ID,
      action: { type: "fill-gaps.check", blankId: "b1", value: "go" },
    });
    expect(first).toMatchObject({ ok: true });

    const second = await widgets.applyWidgetControl({
      userId: STUDENT,
      boardId: BOARD,
      elementId: FILL_GAPS_ID,
      action: { type: "fill-gaps.check", blankId: "b1", value: "goes" },
    });
    expect(second).toMatchObject({ ok: true });
    const stored = await elementsDb.findElement(FILL_GAPS_ID);
    expect(stored?.data).toMatchObject({
      maxAttempts: 2,
      checks: {
        b1: {
          correct: true,
          attempts: 2,
          history: [
            { value: "go", correct: false },
            { value: "goes", correct: true },
          ],
        },
      },
    });

    const further = await widgets.applyWidgetControl({
      userId: STUDENT,
      boardId: BOARD,
      elementId: FILL_GAPS_ID,
      action: { type: "fill-gaps.check", blankId: "b1", value: "goes" },
    });
    expect(further).toEqual({ ok: false, error: "conflict" });

    // Students may not change the attempt limit.
    const forbidden = await widgets.applyWidgetControl({
      userId: STUDENT,
      boardId: BOARD,
      elementId: FILL_GAPS_ID,
      action: { type: "fill-gaps.setMaxAttempts", maxAttempts: 5 },
    });
    expect(forbidden).toEqual({ ok: false, error: "forbidden" });
  });

  it("lets the teacher check a fill-gaps blank and keeps teacher practice out of the aggregate", async () => {
    const checked = await widgets.applyWidgetControl({
      userId: TEACHER,
      boardId: BOARD,
      elementId: FILL_GAPS_ID,
      action: { type: "fill-gaps.check", blankId: "b1", value: "goes" },
    });
    expect(checked).toMatchObject({ ok: true });
    const stored = await elementsDb.findElement(FILL_GAPS_ID);
    expect(stored?.data).toMatchObject({ checks: { b1: { correct: true, answer: "goes", attempts: 1 } } });

    const teacherResponse = await widgets.submitWidgetResponse({
      userId: TEACHER,
      boardId: BOARD,
      elementId: FILL_GAPS_ID,
      response: { kind: "fill-gaps", answers: [{ blankId: "b1", response: "goes" }] },
    });
    expect(teacherResponse).toMatchObject({ ok: true });
    if (teacherResponse.ok) expect(teacherResponse.aggregate).toMatchObject({ responded: 0, expected: 1 });
  });

  it("does not expose a response to another responder's list", async () => {
    await respond({ kind: "quiz", answers: [{ questionId: "q1", choiceIndex: 0 }] }, QUIZ_ID);
    const listed = await widgets.getWidgetResponses(STUDENT, BOARD, QUIZ_ID);
    expect(listed).toMatchObject({ ok: true });
    if (!listed.ok) return;
    expect(listed.responses).toHaveLength(1);
    expect(await responsesDb.listWidgetResponses(QUIZ_ID, 0)).toHaveLength(1);
  });
});

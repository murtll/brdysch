import { describe, expect, it } from "vitest";

import type { FillGapsData, FlashcardsData, MatchingData, QuizData, ScrambleData, TimerData, WidgetAction } from "./types";
import {
  WidgetActionError,
  applyWidgetAction,
  createWidgetData,
  normalizeWidgetData,
  fillGapsBlanks,
  fillGapsCheckHistory,
  fillGapsMaxAttempts,
  fillGapsParts,
  fillGapsPrompt,
  isFillGapsBlankLocked,
  normalizeAnswer,
  pickWheelIndex,
  scoreResponse,
  timerModeOf,
  validateWidgetData,
  wheelTargetRotation,
} from "./widgets";

const ctx = { now: 1_700_000_000_000, rng: () => 0.5 };

const quiz: QuizData = {
  title: "Present simple",
  phase: "running",
  currentIndex: 1,
  questions: [
    { id: "q1", prompt: "She ___ to school.", choices: ["go", "goes", "going"], correctIndex: 1 },
    { id: "q2", prompt: "They ___ football.", choices: ["plays", "play"], correctIndex: 1 },
    { id: "q3", prompt: "I ___ coffee.", choices: ["likes", "like", "liking"], correctIndex: 1 },
  ],
};

describe("quiz scoring", () => {
  it("starts live: a fresh quiz is running and advancing an idle legacy quiz works", () => {
    const fresh: QuizData = { title: "Quiz", questions: quiz.questions, phase: "running", currentIndex: 0 };
    expect(validateWidgetData("quiz", fresh)).toBeNull();

    // Legacy rows that still carry "idle" behave as running instead of waiting for a removed Start.
    const legacy: QuizData = { ...quiz, phase: "idle", currentIndex: 0 };
    expect(applyWidgetAction("quiz", legacy, { type: "quiz.next" }, ctx).data.currentIndex).toBe(1);
  });

  it("counts only correct answers and reports questions.length as maxScore", () => {
    const result = scoreResponse("quiz", quiz, {
      kind: "quiz",
      answers: [
        { questionId: "q1", choiceIndex: 1 },
        { questionId: "q2", choiceIndex: 0 },
        { questionId: "q3", choiceIndex: 1 },
      ],
    });
    expect(result).toEqual({ score: 2, maxScore: 3 });
  });

  it("treats unanswered questions as wrong", () => {
    const result = scoreResponse("quiz", quiz, {
      kind: "quiz",
      answers: [{ questionId: "q1", choiceIndex: 1 }],
    });
    expect(result.score).toBe(1);
    expect(result.maxScore).toBe(3);
  });

  it("keeps the last answer for a question answered twice", () => {
    const result = scoreResponse("quiz", quiz, {
      kind: "quiz",
      answers: [
        { questionId: "q1", choiceIndex: 0 },
        { questionId: "q1", choiceIndex: 1 },
      ],
    });
    expect(result.score).toBe(1);
  });
});

describe("normalizeAnswer", () => {
  it("lowercases, collapses spaces and strips trailing punctuation", () => {
    expect(normalizeAnswer("  Hello   World! ")).toBe("hello world");
    expect(normalizeAnswer("Cats, dogs;")).toBe("cats, dogs");
    expect(normalizeAnswer("Already clean")).toBe("already clean");
  });
});

describe("matching scoring", () => {
  const matching: MatchingData = {
    title: "Pairs",
    phase: "running",
    round: 1,
    leftOrder: [0, 1, 2],
    rightOrder: [2, 1, 0],
    pairs: [
      { id: "p1", left: "go", right: "went" },
      { id: "p2", left: "see", right: "saw" },
      { id: "p3", left: "eat", right: "ate" },
    ],
  };

  it("scores exact id pairs and ignores duplicates and unknown ids", () => {
    const result = scoreResponse("matching", matching, {
      kind: "matching",
      matches: [
        { leftId: "p1", rightId: "p1" },
        { leftId: "p1", rightId: "p1" },
        { leftId: "p2", rightId: "p3" },
        { leftId: "ghost", rightId: "ghost" },
      ],
    });
    expect(result).toEqual({ score: 1, maxScore: 3 });
  });
});

describe("scramble scoring", () => {
  const scramble: ScrambleData = {
    title: "Scramble",
    index: 0,
    phase: "running",
    items: [
      { id: "i1", mode: "scramble", prompt: "go I to school", answer: "I go to school" },
      { id: "i2", mode: "scramble", prompt: "happy She is", answer: "She is happy" },
    ],
  };

  it("rejects the removed gapfill item mode", () => {
    expect(() =>
      applyWidgetAction(
        "scramble",
        { ...scramble, items: [{ id: "x", mode: "gapfill" as never, prompt: "a ___ b", answer: "b" }] },
        { type: "scramble.setItems", items: [{ id: "x", mode: "gapfill" as never, prompt: "a ___ b", answer: "b" }] },
        ctx,
      ),
    ).toThrow(WidgetActionError);
  });

  it("scores each item 1 or 0 and sums them", () => {
    const result = scoreResponse("scramble", scramble, {
      kind: "scramble",
      items: [
        { itemId: "i1", response: " i  go to school " },
        { itemId: "i2", response: "was" },
      ],
    });
    expect(result).toEqual({ score: 1, maxScore: 2 });
  });
});

describe("pickWheelIndex", () => {
  it("stays within [0, n-1] for the rng bounds", () => {
    for (const n of [2, 6, 16]) {
      for (const value of [0, 0.999]) {
        const index = pickWheelIndex(n, () => value);
        expect(index).toBeGreaterThanOrEqual(0);
        expect(index).toBeLessThanOrEqual(n - 1);
      }
    }
  });
});

describe("wheelTargetRotation", () => {
  it("puts the centre of segment i at 0 mod 360", () => {
    for (const n of [2, 6, 16]) {
      const seg = 360 / n;
      for (let i = 0; i < n; i++) {
        const rotation = wheelTargetRotation(0, i, n, 4);
        const centred = (((rotation + i * seg + seg / 2) % 360) + 360) % 360;
        expect(centred).toBeCloseTo(0, 9);
      }
    }
  });

  it("always rotates forward", () => {
    let previous = 0;
    for (const i of [3, 1, 5, 2]) {
      const next = wheelTargetRotation(previous, i, 6, 4);
      expect(next).toBeGreaterThan(previous);
      previous = next;
    }
  });
});

describe("flashcards navigation", () => {
  const deck: FlashcardsData = {
    title: "Irregular verbs",
    cards: [
      { id: "c0", front: "go", back: "went" },
      { id: "c1", front: "see", back: "saw" },
      { id: "c2", front: "eat", back: "ate" },
    ],
    order: [2, 0, 1],
    index: 2,
    flipped: true,
  };

  it("wraps forward and backward around the order", () => {
    const next = applyWidgetAction("flashcards", deck, { type: "flashcards.next" }, ctx);
    expect(next.data.index).toBe(0);
    expect(next.data.flipped).toBe(false);

    const back = applyWidgetAction("flashcards", { ...deck, index: 0, flipped: false }, { type: "flashcards.prev" }, ctx);
    expect(back.data.index).toBe(2);
    expect(back.data.order).toEqual([2, 0, 1]);
  });

  it("accepts optional widget-wide side colours and rejects non-hex ones", () => {
    expect(validateWidgetData("flashcards", { ...deck, frontColor: "#fde68a", backColor: "#bbf7d0" })).toBeNull();
    // Older elements have no colour fields and must stay valid.
    expect(validateWidgetData("flashcards", deck)).toBeNull();
    expect(validateWidgetData("flashcards", { ...deck, frontColor: "yellow" })).not.toBeNull();
    expect(validateWidgetData("flashcards", { ...deck, backColor: 42 })).not.toBeNull();
  });
});

describe("quiz control guards", () => {
  it("reset returns to the first question, running, and asks for stored responses to be deleted", () => {
    const result = applyWidgetAction("quiz", { ...quiz, currentIndex: 2 }, { type: "quiz.reset" }, ctx);
    expect(result.data.phase).toBe("running");
    expect(result.data.currentIndex).toBe(0);
    expect(result.sideEffect).toBe("delete-responses");
  });

  it("moves between questions with prev/next arrows and clamps at both ends", () => {
    const middle = { ...quiz, currentIndex: 1 };
    expect(applyWidgetAction("quiz", middle, { type: "quiz.prev" }, ctx).data.currentIndex).toBe(0);
    expect(applyWidgetAction("quiz", middle, { type: "quiz.next" }, ctx).data.currentIndex).toBe(2);
    expect(applyWidgetAction("quiz", { ...quiz, currentIndex: 0 }, { type: "quiz.prev" }, ctx).data.currentIndex).toBe(0);
    expect(applyWidgetAction("quiz", { ...quiz, currentIndex: 2 }, { type: "quiz.next" }, ctx).data.currentIndex).toBe(2);
  });

  it("setQuestions restarts the quiz running with cleared answers", () => {
    const result = applyWidgetAction("quiz", quiz, { type: "quiz.setQuestions", questions: quiz.questions }, ctx);
    expect(result.data.phase).toBe("running");
    expect(result.sideEffect).toBe("delete-responses");
  });

  it("normalizes legacy idle/finished phases so old elements stay usable", () => {
    // Legacy rows arrive from the database untyped, so the casts mirror what storage can hold.
    expect(normalizeWidgetData("quiz", { ...quiz, phase: "idle" } as QuizData).phase).toBe("running");
    expect(normalizeWidgetData("quiz", { ...quiz, phase: "finished" } as unknown as QuizData).phase).toBe("running");
    expect(normalizeWidgetData("quiz", { ...quiz, phase: "revealed" } as unknown as QuizData).phase).toBe("running");
    expect(normalizeWidgetData("fill-gaps", { title: "x", template: "a ___ b", phase: "revealed" } as unknown as FillGapsData).phase).toBe("running");
    expect(normalizeWidgetData("matching", {
      title: "Pairs", pairs: [], round: 0, leftOrder: [], rightOrder: [], phase: "finished",
    } as unknown as MatchingData).phase).toBe("running");
  });

  it("keeps the last question on screen instead of ending the quiz", () => {
    const last: QuizData = { ...quiz, phase: "running", currentIndex: quiz.questions.length - 1 };
    const result = applyWidgetAction("quiz", last, { type: "quiz.next" }, ctx);
    expect(result.data.currentIndex).toBe(quiz.questions.length - 1);
    expect(result.data.phase).toBe("running");
  });

  it("rejects an action that belongs to another widget kind", () => {
    const action: WidgetAction = { type: "wheel.spin" };
    expect(() => applyWidgetAction("quiz", quiz, action, ctx)).toThrow(WidgetActionError);
  });
});

describe("fill-gaps", () => {
  const template = "She ___(goes) to school and they ___(play) football.";
  const running: FillGapsData = { title: "Fill the gaps", template, phase: "running", entries: {}, checks: {} };

  it("parses numbered blanks and strips answers from the student prompt", () => {
    expect(fillGapsBlanks(template)).toEqual([
      { id: "b1", answer: "goes" },
      { id: "b2", answer: "play" },
    ]);
    expect(fillGapsPrompt(template)).toBe("She ___ to school and they ___ football.");
    expect(fillGapsParts("a ___(x) b ___ c")).toEqual([
      { kind: "text", text: "a " },
      { kind: "blank", blank: { id: "b1", answer: "x" } },
      { kind: "text", text: " b " },
      { kind: "blank", blank: { id: "b2", answer: "" } },
      { kind: "text", text: " c" },
    ]);
  });

  it("scores each blank 1 or 0 after normalising case and spacing", () => {
    expect(
      scoreResponse("fill-gaps", running, {
        kind: "fill-gaps",
        answers: [
          { blankId: "b1", response: "  GOES " },
          { blankId: "b2", response: "plays" },
        ],
      }),
    ).toEqual({ score: 1, maxScore: 2 });
  });

  it("is live on creation and treats a legacy idle phase as running", () => {
    expect(validateWidgetData("fill-gaps", createWidgetData("fill-gaps"))).toBeNull();
    const legacy: FillGapsData = { title: "FillGaps", template, phase: "idle" };
    expect(applyWidgetAction("fill-gaps", legacy, { type: "fill-gaps.input", blankId: "b1", value: "goes" }, ctx).data).toMatchObject({
      phase: "running",
      entries: { b1: "goes" },
    });
  });

  it("stores shared live entries and a per-blank check with the server timestamp", () => {
    const typed = applyWidgetAction("fill-gaps", running, { type: "fill-gaps.input", blankId: "b2", value: "pla" }, ctx);
    expect(typed.data.entries).toEqual({ b2: "pla" });

    const checked = applyWidgetAction("fill-gaps", running, { type: "fill-gaps.check", blankId: "b1", value: "  Goes " }, ctx);
    expect(checked.data.entries).toEqual({ b1: "  Goes " });
    expect(checked.data.checks).toEqual({
      b1: { correct: true, answer: "goes", at: ctx.now, attempts: 1, history: [{ value: "  Goes ", correct: true }] },
    });

    const wrong = applyWidgetAction("fill-gaps", running, { type: "fill-gaps.check", blankId: "b2", value: "plays" }, ctx);
    expect(wrong.data.checks).toEqual({
      b2: { correct: false, answer: "play", at: ctx.now, attempts: 1, history: [{ value: "plays", correct: false }] },
    });

    // A legacy element (no maxAttempts) keeps the old one-try rule: a wrong blank locks too.
    expect(() =>
      applyWidgetAction("fill-gaps", checked.data, { type: "fill-gaps.input", blankId: "b1", value: "go" }, ctx),
    ).toThrow(WidgetActionError);
    expect(() =>
      applyWidgetAction("fill-gaps", wrong.data, { type: "fill-gaps.check", blankId: "b2", value: "play" }, ctx),
    ).toThrow(WidgetActionError);
    // The other blank stays open until it too is checked.
    expect(applyWidgetAction("fill-gaps", checked.data, { type: "fill-gaps.input", blankId: "b2", value: "play" }, ctx).data.entries).toEqual({
      b1: "  Goes ",
      b2: "play",
    });
  });

  it("keeps a wrong blank open until its attempts run out, recording every try", () => {
    const three: FillGapsData = { ...running, maxAttempts: 3 };
    const first = applyWidgetAction("fill-gaps", three, { type: "fill-gaps.check", blankId: "b1", value: "go" }, ctx);
    expect(first.data.checks).toEqual({
      b1: { correct: false, answer: "goes", at: ctx.now, attempts: 1, history: [{ value: "go", correct: false }] },
    });
    // Still editable after the first miss.
    expect(applyWidgetAction("fill-gaps", first.data, { type: "fill-gaps.input", blankId: "b1", value: "goe" }, ctx)).toMatchObject({
      data: { entries: { b1: "goe" } },
    });
    const second = applyWidgetAction("fill-gaps", first.data, { type: "fill-gaps.check", blankId: "b1", value: "went" }, ctx);
    expect(second.data.checks?.["b1"]).toMatchObject({
      correct: false,
      attempts: 2,
      history: [
        { value: "go", correct: false },
        { value: "went", correct: false },
      ],
    });
    const third = applyWidgetAction("fill-gaps", second.data, { type: "fill-gaps.check", blankId: "b1", value: "goes" }, ctx);
    expect(third.data.checks?.["b1"]).toMatchObject({ correct: true, attempts: 3 });
    expect(() =>
      applyWidgetAction("fill-gaps", third.data, { type: "fill-gaps.check", blankId: "b1", value: "goes" }, ctx),
    ).toThrow(WidgetActionError);
  });

  it("locks a wrong blank once the last attempt is spent and keeps the history for the hint", () => {
    const two: FillGapsData = { ...running, maxAttempts: 2 };
    const first = applyWidgetAction("fill-gaps", two, { type: "fill-gaps.check", blankId: "b1", value: "go" }, ctx);
    const second = applyWidgetAction("fill-gaps", first.data, { type: "fill-gaps.check", blankId: "b1", value: "goed" }, ctx);
    expect(second.data.checks?.["b1"]).toMatchObject({ correct: false, attempts: 2 });
    expect(second.data.checks?.["b1"]?.history).toEqual([
      { value: "go", correct: false },
      { value: "goed", correct: false },
    ]);
    expect(() =>
      applyWidgetAction("fill-gaps", second.data, { type: "fill-gaps.input", blankId: "b1", value: "goes" }, ctx),
    ).toThrow(WidgetActionError);
    expect(() =>
      applyWidgetAction("fill-gaps", second.data, { type: "fill-gaps.check", blankId: "b1", value: "goes" }, ctx),
    ).toThrow(WidgetActionError);
  });

  it("re-evaluates locks when the attempt limit changes without dropping answers", () => {
    const one: FillGapsData = { ...running, maxAttempts: 1 };
    const wrong = applyWidgetAction("fill-gaps", one, { type: "fill-gaps.check", blankId: "b1", value: "go" }, ctx);
    expect(() =>
      applyWidgetAction("fill-gaps", wrong.data, { type: "fill-gaps.input", blankId: "b1", value: "goes" }, ctx),
    ).toThrow(WidgetActionError);
    const raised = applyWidgetAction("fill-gaps", wrong.data, { type: "fill-gaps.setMaxAttempts", maxAttempts: 3 }, ctx);
    expect(raised.data.maxAttempts).toBe(3);
    expect(raised.data.checks?.["b1"]).toMatchObject({ history: [{ value: "go", correct: false }] });
    expect(applyWidgetAction("fill-gaps", raised.data, { type: "fill-gaps.input", blankId: "b1", value: "goes" }, ctx).data.entries).toMatchObject({
      b1: "goes",
    });
    expect(() =>
      applyWidgetAction("fill-gaps", one, { type: "fill-gaps.setMaxAttempts", maxAttempts: 0 }, ctx),
    ).toThrow(WidgetActionError);
    expect(() =>
      applyWidgetAction("fill-gaps", one, { type: "fill-gaps.setMaxAttempts", maxAttempts: 11 }, ctx),
    ).toThrow(WidgetActionError);
  });

  it("rejects unknown blanks and non-string values", () => {
    expect(() =>
      applyWidgetAction("fill-gaps", running, { type: "fill-gaps.check", blankId: "b9", value: "x" }, ctx),
    ).toThrow(WidgetActionError);
    expect(() =>
      applyWidgetAction("fill-gaps", running, { type: "fill-gaps.check", blankId: "b1", value: 5 as unknown as string }, ctx),
    ).toThrow(WidgetActionError);
  });

  it("rejects the removed reveal action", () => {
    expect(() =>
      applyWidgetAction("fill-gaps", running, { type: "fill-gaps.reveal" } as unknown as WidgetAction, ctx),
    ).toThrow(WidgetActionError);
    expect(() =>
      applyWidgetAction("quiz", quiz, { type: "quiz.reveal" } as unknown as WidgetAction, ctx),
    ).toThrow(WidgetActionError);
    expect(() =>
      applyWidgetAction("scramble", { title: "S", items: [], index: 0, phase: "running" }, { type: "scramble.reveal" } as unknown as WidgetAction, ctx),
    ).toThrow(WidgetActionError);
  });

  it("transitions through phases and clears entries, checks and responses on reset or template edit", () => {
    const filled: FillGapsData = {
      ...running,
      entries: { b1: "goes" },
      checks: { b1: { correct: true, answer: "goes", at: 1 } },
    };
    expect(applyWidgetAction("fill-gaps", filled, { type: "fill-gaps.reset" }, ctx)).toMatchObject({
      data: { phase: "running", entries: {}, checks: {} },
      sideEffect: "delete-responses",
    });
    expect(applyWidgetAction("fill-gaps", filled, { type: "fill-gaps.setTemplate", template: "a ___ b" }, ctx)).toMatchObject({
      data: { phase: "running", template: "a ___ b", entries: {}, checks: {} },
      sideEffect: "delete-responses",
    });
    expect(() => applyWidgetAction("fill-gaps", running, { type: "fill-gaps.next" } as unknown as WidgetAction, ctx)).toThrow(
      WidgetActionError,
    );
  });

  it("validates the template shape, entries and checks", () => {
    expect(validateWidgetData("fill-gaps", { title: "x", template: "", phase: "running" })).toBeNull();
    expect(validateWidgetData("fill-gaps", { title: "x", template: "a ___ b", phase: "running" })).toBeNull();
    expect(validateWidgetData("fill-gaps", { ...running, entries: { b1: "goes" }, checks: { b1: { correct: true, answer: "goes", at: 5 } } })).toBeNull();
    expect(validateWidgetData("fill-gaps", { title: "x", template: 5, phase: "running" })).not.toBeNull();
    expect(validateWidgetData("fill-gaps", { title: "x", template: "a", phase: "nope" })).not.toBeNull();
    expect(validateWidgetData("fill-gaps", { ...running, entries: { b1: 5 } })).not.toBeNull();
    expect(validateWidgetData("fill-gaps", { ...running, checks: { b1: { correct: "yes", answer: "goes", at: 1 } } })).not.toBeNull();
    expect(validateWidgetData("fill-gaps", { ...running, maxAttempts: 3 })).toBeNull();
    expect(validateWidgetData("fill-gaps", { ...running, maxAttempts: 0 })).not.toBeNull();
    expect(validateWidgetData("fill-gaps", { ...running, maxAttempts: 11 })).not.toBeNull();
    expect(
      validateWidgetData("fill-gaps", {
        ...running,
        checks: { b1: { correct: false, answer: "goes", at: 1, attempts: 2, history: [{ value: "go", correct: false }] } },
      }),
    ).toBeNull();
    expect(
      validateWidgetData("fill-gaps", {
        ...running,
        checks: { b1: { correct: false, answer: "goes", at: 1, history: [{ value: 5, correct: false }] } },
      }),
    ).not.toBeNull();
  });

  it("starts new widgets with three attempts and exposes helpers for attempts, history and locks", () => {
    expect(createWidgetData("fill-gaps").maxAttempts).toBe(3);
    expect(fillGapsMaxAttempts({})).toBe(1);
    expect(fillGapsMaxAttempts({ maxAttempts: 4 })).toBe(4);
    expect(fillGapsMaxAttempts({ maxAttempts: 99 })).toBe(10);
    const check = { correct: false, answer: "goes", at: 1, attempts: 2, history: [{ value: "go", correct: false }] };
    expect(isFillGapsBlankLocked(check, 3)).toBe(false);
    expect(isFillGapsBlankLocked(check, 2)).toBe(true);
    expect(isFillGapsBlankLocked(check, 1)).toBe(true);
    expect(isFillGapsBlankLocked({ correct: true, answer: "goes", at: 1 }, 3)).toBe(true);
    expect(fillGapsCheckHistory(check)).toEqual([{ value: "go", correct: false }]);
    expect(fillGapsCheckHistory({ correct: true, answer: "goes", at: 1 }, "goes")).toEqual([
      { value: "goes", correct: true },
    ]);
  });

  it("checks off the same rules as the old Start button removal: matching and scramble are live too", () => {
    const matching: MatchingData = {
      title: "Pairs",
      phase: "running",
      round: 0,
      leftOrder: [0, 1, 2],
      rightOrder: [2, 1, 0],
      pairs: [
        { id: "p1", left: "a", right: "b" },
        { id: "p2", left: "c", right: "d" },
        { id: "p3", left: "e", right: "f" },
      ],
    };
    expect(applyWidgetAction("matching", matching, { type: "matching.reset" }, ctx)).toMatchObject({
      data: { phase: "running", round: 1, resolved: [], lastAttempt: null },
      sideEffect: "new-round",
    });

    const correct = applyWidgetAction("matching", matching, { type: "matching.attempt", leftId: "p1", rightId: "p1" }, ctx);
    expect(correct.data).toMatchObject({
      resolved: ["p1"],
      lastAttempt: { leftId: "p1", rightId: "p1", correct: true, at: ctx.now },
    });
    const wrong = applyWidgetAction(
      "matching",
      correct.data,
      { type: "matching.attempt", leftId: "p2", rightId: "p3" },
      ctx,
    );
    expect(wrong.data).toMatchObject({
      resolved: ["p1"],
      lastAttempt: { leftId: "p2", rightId: "p3", correct: false, at: ctx.now },
    });
    expect(() =>
      applyWidgetAction("matching", wrong.data, { type: "matching.attempt", leftId: "p1", rightId: "p1" }, ctx),
    ).toThrow(WidgetActionError);
    const scramble: ScrambleData = {
      title: "Scramble",
      phase: "running",
      index: 0,
      items: [{ id: "i1", mode: "scramble", prompt: "a b", answer: "b a" }],
    };
    expect(applyWidgetAction("scramble", scramble, { type: "scramble.reset" }, ctx)).toMatchObject({
      data: { phase: "running", index: 0 },
    });
    expect(applyWidgetAction("scramble", scramble, { type: "scramble.next" }, ctx).data.phase).toBe("revealed");
  });
});

describe("timer and stopwatch", () => {
  const base: TimerData = { title: "Timer", mode: "timer", durationSec: 60, running: false, endsAt: null, remainingMs: 60_000 };
  const stopwatch: TimerData = { ...base, mode: "stopwatch", remainingMs: 0 };

  it("defaults older timer data to timer mode and switches modes cleanly", () => {
    expect(timerModeOf({})).toBe("timer");
    expect(timerModeOf({ mode: "stopwatch" })).toBe("stopwatch");

    const toStopwatch = applyWidgetAction("timer", base, { type: "timer.setMode", mode: "stopwatch" }, ctx);
    expect(toStopwatch.data).toMatchObject({ mode: "stopwatch", running: false, endsAt: null, remainingMs: 0 });

    const toTimer = applyWidgetAction("timer", { ...base, mode: "stopwatch", remainingMs: 12_000 }, { type: "timer.setMode", mode: "timer" }, ctx);
    expect(toTimer.data).toMatchObject({ mode: "timer", running: false, endsAt: null, remainingMs: 60_000 });
  });

  it("counts a stopwatch upward from the server clock and pauses with the elapsed time", () => {
    const started = applyWidgetAction("timer", stopwatch, { type: "timer.start" }, { now: 1_000, rng: () => 0 });
    expect(started.data).toMatchObject({ running: true, endsAt: 1_000 });
    // Elapsed is now - endsAt, so 12.5 s after starting it reads 12.5 s.
    expect(13_500 - (started.data as TimerData).endsAt!).toBe(12_500);

    const paused = applyWidgetAction("timer", started.data, { type: "timer.pause" }, { now: 14_000, rng: () => 0 });
    expect(paused.data).toMatchObject({ running: false, endsAt: null, remainingMs: 13_000 });

    const resumed = applyWidgetAction("timer", paused.data, { type: "timer.start" }, { now: 20_000, rng: () => 0 });
    expect((resumed.data as TimerData).endsAt).toBe(7_000);

    const reset = applyWidgetAction("timer", resumed.data, { type: "timer.reset" }, ctx);
    expect(reset.data).toMatchObject({ mode: "stopwatch", running: false, remainingMs: 0 });
  });

  it("keeps countdown behaviour and rejects an unknown mode", () => {
    const started = applyWidgetAction("timer", base, { type: "timer.start" }, { now: 1_000, rng: () => 0 });
    expect(started.data).toMatchObject({ running: true, endsAt: 61_000 });
    const paused = applyWidgetAction("timer", started.data, { type: "timer.pause" }, { now: 11_000, rng: () => 0 });
    expect(paused.data).toMatchObject({ running: false, remainingMs: 50_000 });
    expect(validateWidgetData("timer", { ...base, mode: "egg" })).not.toBeNull();
  });
});

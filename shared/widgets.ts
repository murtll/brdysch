// Pure widget state machine, scoring and geometry helpers. Shared by server (authoritative
// actions/scoring) and client (rendering, local scoring previews). No Date.now(): callers inject `now`.

import { FLASHCARD_BACK_COLOR, FLASHCARD_FRONT_COLOR, WHEEL_DURATION_MS } from "./constants";
import { isHexColor } from "./richtext";
import type {
  FillGapsAttempt,
  FillGapsCheck,
  FillGapsData,
  MatchAttempt,
  FlashcardsData,
  Flashcard,
  Id,
  MatchPair,
  MatchingData,
  QuizData,
  QuizQuestion,
  ScrambleData,
  ScrambleItem,
  TimerData,
  VocabData,
  WheelData,
  WidgetAction,
  WidgetAggregate,
  WidgetKind,
  WidgetResponse,
  WidgetResponsePayload,
} from "./types";

export interface WidgetDataMap {
  quiz: QuizData;
  flashcards: FlashcardsData;
  wheel: WheelData;
  matching: MatchingData;
  scramble: ScrambleData;
  "fill-gaps": FillGapsData;
  timer: TimerData;
  vocab: VocabData;
}
export type WidgetData = WidgetDataMap[WidgetKind];

export type WidgetSideEffect = "delete-responses" | "new-round" | null;

export interface WidgetActionContext {
  now: number;
  rng: () => number;
}

/** Invalid action, phase or payload. Services map it to `409 conflict`. */
export class WidgetActionError extends Error {
  readonly code = "conflict" as const;

  constructor(message: string) {
    super(message);
    this.name = "WidgetActionError";
  }
}

// Factories, not shared literals: every widget element owns its data arrays.
const WIDGET_DEFAULTS: { [K in WidgetKind]: () => WidgetDataMap[K] } = {
  quiz: () => ({ title: "Quiz", questions: [], phase: "running", currentIndex: 0, round: 0 }),
  flashcards: () => ({
    title: "Flashcards",
    cards: [],
    order: [],
    index: 0,
    flipped: false,
    frontColor: FLASHCARD_FRONT_COLOR,
    backColor: FLASHCARD_BACK_COLOR,
  }),
  wheel: () => ({
    title: "Wheel",
    segments: ["1", "2", "3", "4", "5", "6"],
    spinId: "",
    spinAt: 0,
    durationMs: WHEEL_DURATION_MS,
    rotationDeg: 0,
    resultIndex: null,
  }),
  matching: () => ({
    title: "Matching pairs",
    pairs: [],
    round: 0,
    leftOrder: [],
    rightOrder: [],
    phase: "running",
    resolved: [],
    lastAttempt: null,
  }),
  scramble: () => ({ title: "Word scramble", items: [], index: 0, phase: "running", round: 0 }),
  "fill-gaps": () => ({
    title: "Fill the gaps",
    template: "She ___(goes) to school every day.",
    phase: "running",
    entries: {},
    checks: {},
    maxAttempts: DEFAULT_FILL_GAPS_ATTEMPTS,
    round: 0,
  }),
  timer: () => ({
    title: "Timer",
    mode: "timer",
    durationSec: 300,
    running: false,
    endsAt: null,
    remainingMs: 300_000,
  }),
  vocab: () => ({ title: "Vocabulary", syncRev: 0 }),
};

export function isWidgetKind(kind: string): kind is WidgetKind {
  return Object.hasOwn(WIDGET_DEFAULTS, kind);
}

/**
 * Widgets are live as soon as they exist; "idle" only survives on legacy elements created before
 * the Start button was removed and must behave exactly like "running".
 */
export function isActivePhase(phase: string): boolean {
  return phase === "running" || phase === "idle";
}

/** Gestures any participant (teacher included) may send through `widget.control`. */
const INTERACTIVE_ACTIONS: Record<string, true> = {
  "flashcards.flip": true,
  "fill-gaps.input": true,
  "fill-gaps.check": true,
  "matching.attempt": true,
  "quiz.next": true,
};

export function isInteractiveWidgetAction(type: string): boolean {
  return Object.hasOwn(INTERACTIVE_ACTIONS, type);
}

/**
 * Legacy phases from older elements: "idle" (a removed Start button), "finished" (a removed
 * Finish button) and "revealed" (a removed Reveal button) all mean a live widget.
 */
export function normalizeWidgetData<K extends WidgetKind>(kind: K, data: WidgetDataMap[K]): WidgetDataMap[K] {
  const phase = (data as { phase?: unknown }).phase;
  if (phase === "idle" || phase === "finished") return { ...data, phase: "running" };
  if (phase === "revealed" && (kind === "quiz" || kind === "fill-gaps")) return { ...data, phase: "running" };
  return data;
}

export function createWidgetData<K extends WidgetKind>(kind: K): WidgetDataMap[K] {
  return WIDGET_DEFAULTS[kind]();
}

interface ActionResult {
  data: WidgetData;
  sideEffect: WidgetSideEffect;
}

export function applyWidgetAction<K extends WidgetKind>(
  kind: K,
  data: WidgetDataMap[K],
  action: WidgetAction,
  ctx: WidgetActionContext,
): { data: WidgetDataMap[K]; sideEffect: WidgetSideEffect } {
  const result = applyUnsafe(kind, normalizeWidgetData(kind, data) as WidgetData, action, ctx);
  return { data: result.data as WidgetDataMap[K], sideEffect: result.sideEffect };
}

function applyUnsafe(kind: WidgetKind, data: WidgetData, action: WidgetAction, ctx: WidgetActionContext): ActionResult {
  const actionKind = action.type.slice(0, action.type.indexOf(".")) as WidgetKind;
  if (actionKind !== kind) {
    throw new WidgetActionError(`Action "${action.type}" cannot be applied to a ${kind} widget`);
  }
  switch (kind) {
    case "quiz":
      return quizAction(data as QuizData, action);
    case "flashcards":
      return flashcardsAction(data as FlashcardsData, action, ctx);
    case "wheel":
      return wheelAction(data as WheelData, action, ctx);
    case "matching":
      return matchingAction(data as MatchingData, action, ctx);
    case "scramble":
      return scrambleAction(data as ScrambleData, action);
    case "fill-gaps":
      return fillGapsAction(data as FillGapsData, action, ctx);
    case "timer":
      return timerAction(data as TimerData, action, ctx);
    case "vocab":
      return vocabAction(data as VocabData, action);
  }
}

function quizAction(data: QuizData, action: WidgetAction): ActionResult {
  const current = data;
  switch (action.type) {
    case "quiz.prev": {
      if (current.phase !== "running") throw new WidgetActionError("Quiz can only move while running");
      return { data: { ...current, currentIndex: Math.max(current.currentIndex - 1, 0) }, sideEffect: null };
    }
    case "quiz.next": {
      if (current.phase !== "running") throw new WidgetActionError("Quiz can only advance while running");
      // The last question stays on screen; the teacher resets to start over.
      const last = Math.max(0, current.questions.length - 1);
      return { data: { ...current, currentIndex: Math.min(current.currentIndex + 1, last) }, sideEffect: null };
    }
    case "quiz.reset":
      return {
        data: { ...current, phase: "running", currentIndex: 0, round: (current.round ?? 0) + 1 },
        sideEffect: "delete-responses",
      };
    case "quiz.setQuestions": {
      validateQuestions(action.questions);
      return {
        data: {
          ...current,
          questions: action.questions,
          phase: "running",
          currentIndex: 0,
          round: (current.round ?? 0) + 1,
        },
        sideEffect: "delete-responses",
      };
    }
    default:
      throw new WidgetActionError(`Unsupported quiz action "${action.type}"`);
  }
}

function flashcardsAction(data: FlashcardsData, action: WidgetAction, ctx: WidgetActionContext): ActionResult {
  const count = data.order.length > 0 ? data.order.length : data.cards.length;
  switch (action.type) {
    case "flashcards.next": {
      if (count === 0) throw new WidgetActionError("Deck is empty");
      return { data: { ...data, index: (data.index + 1) % count, flipped: false }, sideEffect: null };
    }
    case "flashcards.prev": {
      if (count === 0) throw new WidgetActionError("Deck is empty");
      return { data: { ...data, index: (data.index - 1 + count) % count, flipped: false }, sideEffect: null };
    }
    case "flashcards.flip":
      return { data: { ...data, flipped: !data.flipped }, sideEffect: null };
    case "flashcards.shuffle": {
      if (data.cards.length < 2) throw new WidgetActionError("Nothing to shuffle");
      return {
        data: { ...data, order: shuffleRange(data.cards.length, ctx.rng), index: 0, flipped: false },
        sideEffect: null,
      };
    }
    case "flashcards.reset":
      return {
        data: { ...data, order: identityRange(data.cards.length), index: 0, flipped: false },
        sideEffect: null,
      };
    case "flashcards.setCards": {
      validateCards(action.cards);
      return {
        data: { ...data, cards: action.cards, order: identityRange(action.cards.length), index: 0, flipped: false },
        sideEffect: null,
      };
    }
    default:
      throw new WidgetActionError(`Unsupported flashcards action "${action.type}"`);
  }
}

function wheelAction(data: WheelData, action: WidgetAction, ctx: WidgetActionContext): ActionResult {
  switch (action.type) {
    case "wheel.spin": {
      const count = data.segments.length;
      if (count < 2) throw new WidgetActionError("A wheel needs at least two segments");
      const resultIndex = pickWheelIndex(count, ctx.rng);
      return {
        data: {
          ...data,
          resultIndex,
          rotationDeg: wheelTargetRotation(data.rotationDeg, resultIndex, count, 4),
          spinId: randomId(),
          spinAt: ctx.now,
          durationMs: WHEEL_DURATION_MS,
        },
        sideEffect: null,
      };
    }
    case "wheel.reset":
      // Keep rotationDeg so the wheel does not jump back.
      return { data: { ...data, resultIndex: null, spinAt: 0 }, sideEffect: null };
    case "wheel.setSegments": {
      const segments = action.segments.map((segment) => segment.trim()).filter((segment) => segment.length > 0);
      if (segments.length < 2 || segments.length > 16) {
        throw new WidgetActionError("A wheel needs between 2 and 16 segments");
      }
      return { data: { ...data, segments, resultIndex: null, spinAt: 0 }, sideEffect: null };
    }
    default:
      throw new WidgetActionError(`Unsupported wheel action "${action.type}"`);
  }
}

function matchingAction(data: MatchingData, action: WidgetAction, ctx: WidgetActionContext): ActionResult {
  const current = data;
  const resolved = current.resolved ?? [];
  switch (action.type) {
    case "matching.attempt": {
      if (current.phase !== "running") throw new WidgetActionError("Matching round is not running");
      const leftId = action.leftId;
      const rightId = action.rightId;
      if (typeof leftId !== "string" || typeof rightId !== "string") {
        throw new WidgetActionError("Pair ids must be strings");
      }
      const left = current.pairs.find((pair) => pair.id === leftId);
      const right = current.pairs.find((pair) => pair.id === rightId);
      if (!left || !right) throw new WidgetActionError("Unknown pair");
      if (resolved.includes(leftId) || resolved.includes(rightId)) {
        throw new WidgetActionError("That pair is already solved");
      }
      const correct = leftId === rightId;
      const attempt: MatchAttempt = { leftId, rightId, correct, at: ctx.now };
      return {
        data: {
          ...current,
          resolved: correct ? [...resolved, leftId] : resolved,
          lastAttempt: attempt,
        },
        sideEffect: null,
      };
    }
    case "matching.shuffle": {
      if (current.phase !== "running") throw new WidgetActionError("Matching round is not running");
      if (current.pairs.length < 2) throw new WidgetActionError("At least two pairs are required");
      return {
        data: {
          ...current,
          round: current.round + 1,
          resolved: [],
          lastAttempt: null,
          leftOrder: shuffleRange(current.pairs.length, ctx.rng),
          rightOrder: shuffleRange(current.pairs.length, ctx.rng),
        },
        sideEffect: "new-round",
      };
    }
    case "matching.reset":
      return {
        data: {
          ...current,
          round: current.round + 1,
          phase: "running",
          resolved: [],
          lastAttempt: null,
          leftOrder: shuffleRange(current.pairs.length, ctx.rng),
          rightOrder: shuffleRange(current.pairs.length, ctx.rng),
        },
        sideEffect: "new-round",
      };
    case "matching.setPairs": {
      validatePairs(action.pairs);
      return {
        data: {
          ...current,
          pairs: action.pairs,
          round: current.round + 1,
          phase: "running",
          resolved: [],
          lastAttempt: null,
          leftOrder: identityRange(action.pairs.length),
          rightOrder: identityRange(action.pairs.length),
        },
        sideEffect: "new-round",
      };
    }
    default:
      throw new WidgetActionError(`Unsupported matching action "${action.type}"`);
  }
}

function scrambleAction(data: ScrambleData, action: WidgetAction): ActionResult {
  const current = data;
  switch (action.type) {
    case "scramble.next": {
      if (current.phase !== "running") throw new WidgetActionError("Scramble is not running");
      if (current.items.length === 0) return { data: current, sideEffect: null };
      if (current.index >= current.items.length - 1) {
        return { data: { ...current, phase: "revealed" }, sideEffect: null };
      }
      return { data: { ...current, index: current.index + 1 }, sideEffect: null };
    }
    case "scramble.reset":
      return {
        data: { ...current, phase: "running", index: 0, round: (current.round ?? 0) + 1 },
        sideEffect: "delete-responses",
      };
    case "scramble.setItems": {
      validateScrambleItems(action.items);
      return {
        data: { ...current, items: action.items, index: 0, phase: "running", round: (current.round ?? 0) + 1 },
        sideEffect: "delete-responses",
      };
    }
    default:
      throw new WidgetActionError(`Unsupported scramble action "${action.type}"`);
  }
}

const MAX_FILL_GAPS_VALUE = 500;
export const MIN_FILL_GAPS_ATTEMPTS = 1;
export const MAX_FILL_GAPS_ATTEMPTS = 10;
/** New widgets start with three tries; older elements without the field keep the old one-try rule. */
export const DEFAULT_FILL_GAPS_ATTEMPTS = 3;

/** Attempts allowed per blank, clamped for safety; absent on older elements means one attempt. */
export function fillGapsMaxAttempts(data: Pick<FillGapsData, "maxAttempts">): number {
  const value = data.maxAttempts;
  if (typeof value !== "number" || !Number.isInteger(value)) return 1;
  return Math.min(MAX_FILL_GAPS_ATTEMPTS, Math.max(MIN_FILL_GAPS_ATTEMPTS, value));
}

/** Attempts already spent on a blank; a legacy check without the counter spent exactly one. */
export function fillGapsCheckAttempts(check: FillGapsCheck | undefined): number {
  if (check === undefined) return 0;
  return check.attempts ?? 1;
}

export function isFillGapsBlankLocked(check: FillGapsCheck | undefined, maxAttempts: number): boolean {
  if (check === undefined) return false;
  if (check.correct) return true;
  return fillGapsCheckAttempts(check) >= maxAttempts;
}

/** Previous attempts for a blank, oldest first; a legacy check falls back to the stored entry. */
export function fillGapsCheckHistory(check: FillGapsCheck | undefined, fallback?: string): FillGapsAttempt[] {
  if (check === undefined) return [];
  if (check.history !== undefined) return check.history;
  if (fallback !== undefined && fallback.length > 0) return [{ value: fallback, correct: check.correct }];
  return [];
}

function fillGapsBlankOf(template: string, blankId: unknown): FillGapsBlank {
  if (typeof blankId !== "string") throw new WidgetActionError("Blank id is missing");
  const blank = fillGapsBlanks(template).find((entry) => entry.id === blankId);
  if (!blank) throw new WidgetActionError("Unknown blank");
  return blank;
}

function fillGapsValue(value: unknown): string {
  if (typeof value !== "string") throw new WidgetActionError("Answer must be a string");
  if (value.length > MAX_FILL_GAPS_VALUE) throw new WidgetActionError("Answer is too long");
  return value;
}

function fillGapsAction(data: FillGapsData, action: WidgetAction, ctx: WidgetActionContext): ActionResult {
  const current = data;
  const entries = current.entries ?? {};
  const checks = current.checks ?? {};
  const maxAttempts = fillGapsMaxAttempts(current);
  // Edits replace the stored template, so blanks and their entries/checks stay in lockstep.
  const cleared = (template: string): FillGapsData => ({
    ...current,
    template,
    phase: "running",
    entries: {},
    checks: {},
    round: (current.round ?? 0) + 1,
  });
  switch (action.type) {
    case "fill-gaps.reset":
      return { data: cleared(current.template), sideEffect: "delete-responses" };
    case "fill-gaps.setTemplate": {
      if (fillGapsBlanks(action.template).length === 0) throw new WidgetActionError("Add at least one blank");
      return { data: cleared(action.template), sideEffect: "delete-responses" };
    }
    case "fill-gaps.setMaxAttempts": {
      const next = action.maxAttempts;
      if (
        typeof next !== "number" ||
        !Number.isInteger(next) ||
        next < MIN_FILL_GAPS_ATTEMPTS ||
        next > MAX_FILL_GAPS_ATTEMPTS
      ) {
        throw new WidgetActionError("Attempts must be between 1 and 10");
      }
      if (next === maxAttempts) return { data: current, sideEffect: null };
      // Changing the limit re-evaluates locks from the stored attempt counts; entries and history stay.
      return { data: { ...current, maxAttempts: next }, sideEffect: null };
    }
    case "fill-gaps.input": {
      if (current.phase !== "running") throw new WidgetActionError("Fill the gaps is not editable");
      const blank = fillGapsBlankOf(current.template, action.blankId);
      if (isFillGapsBlankLocked(checks[blank.id], maxAttempts)) {
        throw new WidgetActionError("This blank is already checked");
      }
      const value = fillGapsValue(action.value);
      return { data: { ...current, entries: { ...entries, [blank.id]: value } }, sideEffect: null };
    }
    case "fill-gaps.check": {
      if (current.phase !== "running") throw new WidgetActionError("Fill the gaps is not editable");
      const blank = fillGapsBlankOf(current.template, action.blankId);
      const existing = checks[blank.id];
      if (isFillGapsBlankLocked(existing, maxAttempts)) throw new WidgetActionError("This blank is already checked");
      const value = fillGapsValue(action.value);
      const attempts = fillGapsCheckAttempts(existing) + 1;
      const correct = normalizeAnswer(value) === normalizeAnswer(blank.answer);
      const history = [...fillGapsCheckHistory(existing, entries[blank.id]), { value, correct }].slice(
        -MAX_FILL_GAPS_ATTEMPTS,
      );
      const check: FillGapsCheck = { correct, answer: blank.answer, at: ctx.now, attempts, history };
      return {
        data: { ...current, entries: { ...entries, [blank.id]: value }, checks: { ...checks, [blank.id]: check } },
        sideEffect: null,
      };
    }
    default:
      throw new WidgetActionError(`Unsupported fill-gaps action "${action.type}"`);
  }
}


export type TimerMode = "timer" | "stopwatch";

export function timerModeOf(data: Pick<TimerData, "mode">): TimerMode {
  return data.mode === "stopwatch" ? "stopwatch" : "timer";
}

function vocabAction(data: VocabData, action: WidgetAction): ActionResult {
  switch (action.type) {
    case "vocab.reset":
      return { data: { ...data, syncRev: data.syncRev + 1 }, sideEffect: null };
    case "vocab.setTitle": {
      const title = action.title.trim().slice(0, 120);
      if (title === "") throw new WidgetActionError("Title cannot be empty");
      return { data: { ...data, title }, sideEffect: null };
    }
    default:
      throw new WidgetActionError(`Unsupported vocab action "${action.type}"`);
  }
}

function timerAction(data: TimerData, action: WidgetAction, ctx: WidgetActionContext): ActionResult {
  const mode = timerModeOf(data);
  switch (action.type) {
    case "timer.start": {
      if (data.running) throw new WidgetActionError("Timer is already running");
      if (mode === "stopwatch") {
        // Stopwatch: `endsAt` is shifted back by the elapsed time, so elapsed = now - endsAt.
        const elapsed = Math.max(0, data.remainingMs);
        return { data: { ...data, running: true, endsAt: ctx.now - elapsed }, sideEffect: null };
      }
      const remaining = data.remainingMs > 0 ? data.remainingMs : data.durationSec * 1000;
      return { data: { ...data, running: true, endsAt: ctx.now + remaining }, sideEffect: null };
    }
    case "timer.pause": {
      if (!data.running || data.endsAt === null) throw new WidgetActionError("Timer is not running");
      const value = mode === "stopwatch" ? Math.max(0, ctx.now - data.endsAt) : Math.max(0, data.endsAt - ctx.now);
      return {
        data: { ...data, running: false, endsAt: null, remainingMs: value },
        sideEffect: null,
      };
    }
    case "timer.reset":
      return {
        data: { ...data, running: false, endsAt: null, remainingMs: mode === "stopwatch" ? 0 : data.durationSec * 1000 },
        sideEffect: null,
      };
    case "timer.setDuration": {
      const durationSec = action.durationSec;
      if (!Number.isFinite(durationSec) || durationSec < 5 || durationSec > 3600) {
        throw new WidgetActionError("Duration must be between 5 and 3600 seconds");
      }
      return {
        data: { ...data, durationSec, running: false, endsAt: null, remainingMs: durationSec * 1000 },
        sideEffect: null,
      };
    }
    case "timer.setMode": {
      if (action.mode !== "timer" && action.mode !== "stopwatch") throw new WidgetActionError("Unknown timer mode");
      return {
        data: {
          ...data,
          mode: action.mode,
          running: false,
          endsAt: null,
          remainingMs: action.mode === "stopwatch" ? 0 : data.durationSec * 1000,
        },
        sideEffect: null,
      };
    }
    default:
      throw new WidgetActionError(`Unsupported timer action "${action.type}"`);
  }
}

// ---------- Scoring ----------

export interface ScoreResult {
  score: number;
  maxScore: number;
}

export function scoreResponse(kind: WidgetKind, data: WidgetData, payload: WidgetResponsePayload): ScoreResult {
  if (payload.kind !== kind) throw new WidgetActionError(`Expected a ${kind} response`);
  switch (kind) {
    case "quiz":
      return scoreQuiz(data as QuizData, payload as Extract<WidgetResponsePayload, { kind: "quiz" }>);
    case "matching":
      return scoreMatching(data as MatchingData, payload as Extract<WidgetResponsePayload, { kind: "matching" }>);
    case "scramble":
      return scoreScramble(data as ScrambleData, payload as Extract<WidgetResponsePayload, { kind: "scramble" }>);
    case "fill-gaps":
      return scoreFillGaps(data as FillGapsData, payload as Extract<WidgetResponsePayload, { kind: "fill-gaps" }>);
    default:
      return { score: 0, maxScore: 0 };
  }
}

function scoreQuiz(data: QuizData, payload: Extract<WidgetResponsePayload, { kind: "quiz" }>): ScoreResult {
  const answers = new Map<Id, number>();
  for (const answer of payload.answers) answers.set(answer.questionId, answer.choiceIndex);
  let score = 0;
  for (const question of data.questions) {
    if (answers.get(question.id) === question.correctIndex) score += 1;
  }
  return { score, maxScore: data.questions.length };
}

function scoreMatching(data: MatchingData, payload: Extract<WidgetResponsePayload, { kind: "matching" }>): ScoreResult {
  const pairIds = new Set<Id>(data.pairs.map((pair) => pair.id));
  const counted = new Set<Id>();
  for (const match of payload.matches) {
    if (match.leftId !== match.rightId) continue;
    if (!pairIds.has(match.leftId)) continue;
    if (counted.has(match.leftId)) continue;
    counted.add(match.leftId);
  }
  return { score: counted.size, maxScore: data.pairs.length };
}

function scoreScramble(data: ScrambleData, payload: Extract<WidgetResponsePayload, { kind: "scramble" }>): ScoreResult {
  const responses = new Map<Id, string>();
  for (const entry of payload.items) responses.set(entry.itemId, entry.response);
  let score = 0;
  for (const item of data.items) {
    const response = responses.get(item.id);
    if (response === undefined) continue;
    if (normalizeAnswer(response) === normalizeAnswer(item.answer)) score += 1;
  }
  return { score, maxScore: data.items.length };
}

function scoreFillGaps(data: FillGapsData, payload: Extract<WidgetResponsePayload, { kind: "fill-gaps" }>): ScoreResult {
  const blanks = fillGapsBlanks(data.template);
  const responses = new Map<Id, string>();
  for (const answer of payload.answers) responses.set(answer.blankId, answer.response);
  let score = 0;
  for (const blank of blanks) {
    const response = responses.get(blank.id);
    if (response === undefined) continue;
    if (normalizeAnswer(response) === normalizeAnswer(blank.answer)) score += 1;
  }
  return { score, maxScore: blanks.length };
}

export interface AggregateStatsInput {
  elementId: Id;
  round: number;
  kind: WidgetKind;
  data: WidgetData;
  expected: number;
  responses: Pick<WidgetResponse, "userId" | "score" | "maxScore">[];
}

export function aggregateStats(input: AggregateStatsInput): WidgetAggregate {
  const { elementId, round, kind, data, expected, responses } = input;
  const maxScore = maxScoreFor(kind, data);
  const seen = new Set<Id>();
  let total = 0;
  let correctCount = 0;
  for (const response of responses) {
    if (seen.has(response.userId)) continue;
    seen.add(response.userId);
    total += response.score;
    if (maxScore > 0 && response.score >= maxScore) correctCount += 1;
  }
  const responded = seen.size;
  return {
    elementId,
    round,
    responded,
    expected,
    avgScore: responded === 0 ? 0 : Math.round((total / responded) * 100) / 100,
    maxScore,
    correctCount,
  };
}

export function maxScoreFor(kind: WidgetKind, data: WidgetData): number {
  switch (kind) {
    case "quiz":
      return (data as QuizData).questions.length;
    case "matching":
      return (data as MatchingData).pairs.length;
    case "scramble":
      return (data as ScrambleData).items.length;
    case "fill-gaps":
      return fillGapsBlanks((data as FillGapsData).template).length;
    default:
      return 0;
  }
}

// ---------- Data validation ----------

const MAX_QUESTIONS = 100;
const MAX_CARDS = 200;
const MAX_PAIRS = 12;
const MAX_SCRAMBLE_ITEMS = 20;
const MIN_WHEEL_SEGMENTS = 2;
const MAX_WHEEL_SEGMENTS = 16;
const MIN_CHOICES = 2;
const MAX_CHOICES = 6;

type Fields = Record<string, unknown>;

function isFields(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIdentifier(value: unknown): value is Id {
  return typeof value === "string" && value.length > 0;
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isInteger(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0;
}

function checkList(value: unknown, field: string, max: number, min = 0): string | null {
  if (!Array.isArray(value)) return `${field} must be an array`;
  if (value.length < min || value.length > max) return `${field} must have ${min} to ${max} entries`;
  return null;
}

function checkEnum(value: unknown, field: string, allowed: readonly string[]): string | null {
  return typeof value === "string" && allowed.includes(value) ? null : `${field} is not a valid value`;
}

/** Index into a list of `count` entries; an empty list only allows 0. */
function checkPosition(value: unknown, field: string, count: number): string | null {
  if (!isInteger(value)) return `${field} must be a non-negative integer`;
  return count > 0 && value >= count ? `${field} is out of range` : null;
}

function checkOrder(value: unknown, field: string, count: number): string | null {
  if (!Array.isArray(value)) return `${field} must be an array`;
  for (const entry of value) {
    if (!isInteger(entry) || entry >= count) return `${field} is out of range`;
  }
  return null;
}

function checkQuizData(data: Fields): string | null {
  const listError = checkList(data["questions"], "questions", MAX_QUESTIONS);
  if (listError !== null) return listError;
  const questions = data["questions"] as unknown[];
  for (const question of questions) {
    if (!isFields(question)) return "each question must be an object";
    if (!isIdentifier(question["id"])) return "question id must be a non-empty string";
    if (typeof question["prompt"] !== "string") return "question prompt must be a string";
    const choices = question["choices"];
    if (!Array.isArray(choices) || choices.length < MIN_CHOICES || choices.length > MAX_CHOICES) {
      return `a question needs ${MIN_CHOICES} to ${MAX_CHOICES} choices`;
    }
    if (!choices.every((choice) => typeof choice === "string")) return "choices must be strings";
    if (!isInteger(question["correctIndex"]) || question["correctIndex"] >= choices.length) {
      return "correctIndex is out of range";
    }
  }
  const phaseError = checkEnum(data["phase"], "phase", ["idle", "running"]);
  if (phaseError !== null) return phaseError;
  if (data["round"] !== undefined && !isInteger(data["round"])) return "round must be a non-negative integer";
  return checkPosition(data["currentIndex"], "currentIndex", questions.length);
}

function checkFlashcardsData(data: Fields): string | null {
  const listError = checkList(data["cards"], "cards", MAX_CARDS);
  if (listError !== null) return listError;
  const cards = data["cards"] as unknown[];
  for (const card of cards) {
    if (!isFields(card)) return "each card must be an object";
    if (!isIdentifier(card["id"])) return "card id must be a non-empty string";
    if (typeof card["front"] !== "string" || typeof card["back"] !== "string") return "card text must be strings";
  }
  const orderError = checkOrder(data["order"], "order", cards.length);
  if (orderError !== null) return orderError;
  if (typeof data["flipped"] !== "boolean") return "flipped must be a boolean";
  for (const field of ["frontColor", "backColor"] as const) {
    const color = data[field];
    if (color !== undefined && (typeof color !== "string" || !isHexColor(color))) {
      return `${field} must be a hex colour`;
    }
  }
  const order = data["order"] as unknown[];
  return checkPosition(data["index"], "index", order.length > 0 ? order.length : cards.length);
}

function checkWheelData(data: Fields): string | null {
  const listError = checkList(data["segments"], "segments", MAX_WHEEL_SEGMENTS, MIN_WHEEL_SEGMENTS);
  if (listError !== null) return listError;
  const segments = data["segments"] as string[];
  if (!segments.every((segment) => typeof segment === "string" && segment.length > 0)) {
    return "segments must be non-empty strings";
  }
  if (typeof data["spinId"] !== "string") return "spinId must be a string";
  if (!isCount(data["spinAt"])) return "spinAt must be a number";
  if (!isCount(data["durationMs"]) || data["durationMs"] <= 0) return "durationMs must be a positive number";
  if (!isCount(data["rotationDeg"])) return "rotationDeg must be a number";
  const resultIndex = data["resultIndex"];
  if (resultIndex !== null && !isInteger(resultIndex)) return "resultIndex must be null or an index";
  if (resultIndex !== null && resultIndex >= segments.length) return "resultIndex is out of range";
  return null;
}

function checkMatchingData(data: Fields): string | null {
  const listError = checkList(data["pairs"], "pairs", MAX_PAIRS);
  if (listError !== null) return listError;
  const pairs = data["pairs"] as unknown[];
  for (const pair of pairs) {
    if (!isFields(pair)) return "each pair must be an object";
    if (!isIdentifier(pair["id"])) return "pair id must be a non-empty string";
    if (typeof pair["left"] !== "string" || typeof pair["right"] !== "string") return "pair text must be strings";
  }
  const leftError = checkOrder(data["leftOrder"], "leftOrder", pairs.length);
  if (leftError !== null) return leftError;
  const rightError = checkOrder(data["rightOrder"], "rightOrder", pairs.length);
  if (rightError !== null) return rightError;
  if (!isInteger(data["round"])) return "round must be a non-negative integer";
  const phaseError = checkEnum(data["phase"], "phase", ["idle", "running"]);
  if (phaseError !== null) return phaseError;
  const resolved = data["resolved"];
  if (resolved !== undefined) {
    if (!Array.isArray(resolved) || resolved.length > MAX_PAIRS) return "resolved must be an array of pair ids";
    const pairIds = new Set(pairs.map((pair) => (pair as Fields)["id"]));
    if (!resolved.every((entry) => typeof entry === "string" && pairIds.has(entry))) {
      return "resolved contains an unknown pair id";
    }
  }
  const attempt = data["lastAttempt"];
  if (attempt !== undefined && attempt !== null) {
    if (!isFields(attempt)) return "lastAttempt must be an object";
    if (typeof attempt["leftId"] !== "string" || typeof attempt["rightId"] !== "string") {
      return "attempt ids must be strings";
    }
    if (typeof attempt["correct"] !== "boolean") return "attempt correctness must be a boolean";
    if (!isCount(attempt["at"])) return "attempt time must be a number";
  }
  return null;
}

function checkScrambleData(data: Fields): string | null {
  const listError = checkList(data["items"], "items", MAX_SCRAMBLE_ITEMS);
  if (listError !== null) return listError;
  const items = data["items"] as unknown[];
  for (const item of items) {
    if (!isFields(item)) return "each item must be an object";
    if (!isIdentifier(item["id"])) return "item id must be a non-empty string";
    if (item["mode"] !== "scramble" && item["mode"] !== "gapfill") return "item mode is not a valid value";
    if (typeof item["prompt"] !== "string" || typeof item["answer"] !== "string") {
      return "item text must be strings";
    }
  }
  const phaseError = checkEnum(data["phase"], "phase", ["idle", "running", "revealed"]);
  if (phaseError !== null) return phaseError;
  if (data["round"] !== undefined && !isInteger(data["round"])) return "round must be a non-negative integer";
  return checkPosition(data["index"], "index", items.length);
}

const FILL_GAPS_KEY_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_FILL_GAPS_ENTRIES = 200;

function checkFillGapsEntries(value: unknown): string | null {
  if (value === undefined) return null;
  if (!isFields(value)) return "entries must be an object";
  const keys = Object.keys(value);
  if (keys.length > MAX_FILL_GAPS_ENTRIES) return "too many entries";
  for (const key of keys) {
    if (!FILL_GAPS_KEY_RE.test(key)) return "entry id is invalid";
    const entry = value[key];
    if (typeof entry !== "string" || entry.length > MAX_FILL_GAPS_VALUE) return "entry must be a short string";
  }
  return null;
}

function checkFillGapsChecks(value: unknown): string | null {
  if (value === undefined) return null;
  if (!isFields(value)) return "checks must be an object";
  const keys = Object.keys(value);
  if (keys.length > MAX_FILL_GAPS_ENTRIES) return "too many checks";
  for (const key of keys) {
    if (!FILL_GAPS_KEY_RE.test(key)) return "check id is invalid";
    const check = value[key];
    if (!isFields(check)) return "check must be an object";
    if (typeof check["correct"] !== "boolean") return "check correctness must be a boolean";
    const answer = check["answer"];
    if (answer !== undefined && (typeof answer !== "string" || answer.length > MAX_FILL_GAPS_VALUE)) {
      return "check answer must be a short string";
    }
    if (!isCount(check["at"])) return "check time must be a number";
    const attempts = check["attempts"];
    if (attempts !== undefined && (!isInteger(attempts) || attempts < 1 || attempts > MAX_FILL_GAPS_ATTEMPTS)) {
      return "check attempts must be between 1 and 10";
    }
    const history = check["history"];
    if (history !== undefined) {
      if (!Array.isArray(history) || history.length > MAX_FILL_GAPS_ATTEMPTS) {
        return "check history must be a short array";
      }
      for (const entry of history) {
        if (!isFields(entry)) return "check history entries must be objects";
        if (typeof entry["value"] !== "string" || entry["value"].length > MAX_FILL_GAPS_VALUE) {
          return "check history values must be short strings";
        }
        if (typeof entry["correct"] !== "boolean") return "check history correctness must be a boolean";
      }
    }
  }
  return null;
}

function checkFillGapsData(data: Fields): string | null {
  if (typeof data["template"] !== "string") return "template must be a string";
  // An empty template is allowed (like an empty quiz): the widget can be placed and filled in later.
  if (data["template"].length > 10_000) return "template is too long";
  const phaseError = checkEnum(data["phase"], "phase", ["idle", "running"]);
  if (phaseError !== null) return phaseError;
  if (data["round"] !== undefined && !isInteger(data["round"])) return "round must be a non-negative integer";
  const maxAttempts = data["maxAttempts"];
  if (
    maxAttempts !== undefined &&
    (!isInteger(maxAttempts) || maxAttempts < MIN_FILL_GAPS_ATTEMPTS || maxAttempts > MAX_FILL_GAPS_ATTEMPTS)
  ) {
    return "maxAttempts must be between 1 and 10";
  }
  return checkFillGapsEntries(data["entries"]) ?? checkFillGapsChecks(data["checks"]);
}

function checkTimerData(data: Fields): string | null {
  const durationSec = data["durationSec"];
  if (!isCount(durationSec) || durationSec < 5 || durationSec > 3600) {
    return "durationSec must be between 5 and 3600";
  }
  if (typeof data["running"] !== "boolean") return "running must be a boolean";
  const endsAt = data["endsAt"];
  if (endsAt !== null && !isCount(endsAt)) return "endsAt must be null or a number";
  const remainingMs = data["remainingMs"];
  if (!isCount(remainingMs) || remainingMs < 0) return "remainingMs must be a non-negative number";
  if (data["mode"] !== undefined && data["mode"] !== "timer" && data["mode"] !== "stopwatch") {
    return "mode must be timer or stopwatch";
  }
  return null;
}

/**
 * Structural check of a widget element's `data` before it is stored or broadcast. Returns the first
 * problem, or null when the payload is usable. Bound to the same limits the action machine enforces.
 */
function checkVocabData(data: Record<string, unknown>): string | null {
  if (!isCount(data["syncRev"]) || !Number.isInteger(data["syncRev"]) || data["syncRev"] < 0) {
    return "syncRev must be a non-negative integer";
  }
  return null;
}

export function validateWidgetData(kind: WidgetKind, data: unknown): string | null {
  if (!isFields(data)) return "data must be an object";
  if (typeof data["title"] !== "string") return "title must be a string";
  switch (kind) {
    case "quiz":
      return checkQuizData(data);
    case "flashcards":
      return checkFlashcardsData(data);
    case "wheel":
      return checkWheelData(data);
    case "matching":
      return checkMatchingData(data);
    case "scramble":
      return checkScrambleData(data);
    case "fill-gaps":
      return checkFillGapsData(data);
    case "timer":
      return checkTimerData(data);
    case "vocab":
      return checkVocabData(data);
  }
}

// ---------- Text helpers ----------

/** A blank in a fill-the-gaps template: `___` or `___(answer)`, numbered left to right. */
export interface FillGapsBlank {
  id: Id;
  answer: string;
}

const FILL_GAPS_BLANK_RE = /_{3,}(?:\(([^)]*)\))?/g;

export function fillGapsBlanks(template: string): FillGapsBlank[] {
  const blanks: FillGapsBlank[] = [];
  for (const match of template.matchAll(FILL_GAPS_BLANK_RE)) {
    blanks.push({ id: `b${blanks.length + 1}`, answer: (match[1] ?? "").trim() });
  }
  return blanks;
}

/** The template as students see it: answers in parentheses stripped, blank underscores kept. */
export function fillGapsPrompt(template: string): string {
  return template.replace(FILL_GAPS_BLANK_RE, "___");
}

export type FillGapsPart = { kind: "text"; text: string } | { kind: "blank"; blank: FillGapsBlank };

/** Splits a template into plain-text segments and blanks in reading order. */
export function fillGapsParts(template: string): FillGapsPart[] {
  const parts: FillGapsPart[] = [];
  let cursor = 0;
  let index = 0;
  for (const match of template.matchAll(FILL_GAPS_BLANK_RE)) {
    const start = match.index ?? 0;
    if (start > cursor) parts.push({ kind: "text", text: template.slice(cursor, start) });
    parts.push({ kind: "blank", blank: { id: `b${index + 1}`, answer: (match[1] ?? "").trim() } });
    index += 1;
    cursor = start + match[0].length;
  }
  if (cursor < template.length) parts.push({ kind: "text", text: template.slice(cursor) });
  return parts;
}

export function normalizeAnswer(value: string): string {
  return value.toLowerCase().trim().replace(/\s+/g, " ").replace(/[.,!?;:]$/, "");
}

export function scrambleTiles(prompt: string, rng: () => number): string[] {
  const words = prompt.split(" ").filter((word) => word.length > 0);
  return shuffleInPlace(words, rng);
}

// ---------- Wheel geometry ----------

export function pickWheelIndex(n: number, rng: () => number): number {
  if (!Number.isFinite(n) || n < 1) return 0;
  const raw = Math.floor(rng() * n);
  return Math.min(n - 1, Math.max(0, raw));
}

/**
 * Rotation that brings the centre of segment `i` under the 12 o'clock pointer, always moving
 * forward: `turns` extra full revolutions plus the delta to the segment centre.
 */
export function wheelTargetRotation(prevDeg: number, i: number, n: number, turns: number): number {
  const seg = 360 / n;
  const target = (360 - ((i * seg + seg / 2) % 360)) % 360;
  const delta = ((target - (prevDeg % 360)) + 360) % 360;
  return prevDeg + 360 * turns + delta;
}

// ---------- Time ----------

export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  const pad = (value: number): string => value.toString().padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

// ---------- Internals ----------

function shuffleInPlace<T>(items: T[], rng: () => number): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const raw = Math.floor(rng() * (i + 1));
    const j = Math.min(i, Math.max(0, raw));
    const item = items[i] as T;
    items[i] = items[j] as T;
    items[j] = item;
  }
  return items;
}

function identityRange(n: number): number[] {
  return Array.from({ length: n }, (_, index) => index);
}

function shuffleRange(n: number, rng: () => number): number[] {
  return shuffleInPlace(identityRange(n), rng);
}

function randomId(): Id {
  return globalThis.crypto.randomUUID();
}

function validateQuestions(questions: QuizQuestion[]): void {
  if (!Array.isArray(questions) || questions.length > 100) throw new WidgetActionError("Invalid question list");
  for (const question of questions) {
    if (typeof question.id !== "string" || question.id.length === 0) throw new WidgetActionError("Question id missing");
    if (typeof question.prompt !== "string") throw new WidgetActionError("Question prompt missing");
    if (!Array.isArray(question.choices) || question.choices.length < 2 || question.choices.length > 6) {
      throw new WidgetActionError("A question needs between 2 and 6 choices");
    }
    if (!Number.isInteger(question.correctIndex) || question.correctIndex < 0 || question.correctIndex >= question.choices.length) {
      throw new WidgetActionError("Correct choice is out of range");
    }
  }
}

function validateCards(cards: Flashcard[]): void {
  if (!Array.isArray(cards) || cards.length > 200) throw new WidgetActionError("Invalid card list");
  for (const card of cards) {
    if (typeof card.id !== "string" || card.id.length === 0) throw new WidgetActionError("Card id missing");
    if (typeof card.front !== "string" || typeof card.back !== "string") throw new WidgetActionError("Card text missing");
  }
}

function validatePairs(pairs: MatchPair[]): void {
  if (!Array.isArray(pairs) || pairs.length < 2 || pairs.length > 12) {
    throw new WidgetActionError("Matching needs between 2 and 12 pairs");
  }
  for (const pair of pairs) {
    if (typeof pair.id !== "string" || pair.id.length === 0) throw new WidgetActionError("Pair id missing");
    if (typeof pair.left !== "string" || typeof pair.right !== "string") {
      throw new WidgetActionError("Pair text missing");
    }
  }
}

function validateScrambleItems(items: ScrambleItem[]): void {
  if (!Array.isArray(items) || items.length < 1 || items.length > 20) {
    throw new WidgetActionError("Scramble needs between 1 and 20 items");
  }
  for (const item of items) {
    if (typeof item.id !== "string" || item.id.length === 0) throw new WidgetActionError("Item id missing");
    if (item.mode !== "scramble") throw new WidgetActionError("Unknown item mode");
    if (typeof item.prompt !== "string" || typeof item.answer !== "string") {
      throw new WidgetActionError("Item text missing");
    }
  }
}

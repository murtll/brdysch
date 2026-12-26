import { isElementLocked, isElementLockedForAll } from "../../shared/elements";
import { can } from "../../shared/permissions";
import type {
  Element,
  Id,
  QuizQuestion,
  WidgetAction,
  WidgetAggregate,
  WidgetResponse,
  WidgetResponsePayload,
  WidgetVerdict,
  WidgetElement,
} from "../../shared/types";
import {
  aggregateStats,
  applyWidgetAction,
  fillGapsBlanks,
  isActivePhase,
  isInteractiveWidgetAction,
  isWidgetKind,
  normalizeAnswer,
  scoreResponse,
  WidgetActionError,
} from "../../shared/widgets";
import type { WidgetData, WidgetSideEffect } from "../../shared/widgets";
import { findBoardElementAccess } from "../db/elements";
import { deleteWidgetResponses, listWidgetResponses, upsertWidgetResponse } from "../db/widgetResponses";
import { listStudentIds } from "../db/members";
import { fail } from "../lib/errors";
import type { Fail } from "../lib/errors";
import { updateElementAsUser } from "./elements";

/** Responses are keyed by round: matching advances its round, quiz and scramble always use 0. */
function roundOf(element: WidgetElement): number {
  return element.kind === "matching" ? element.data.round : 0;
}

function acceptsResponses(element: WidgetElement): boolean {
  switch (element.kind) {
    case "quiz":
    case "fill-gaps":
      return isActivePhase(element.data.phase);
    case "matching":
    case "scramble":
      return isActivePhase(element.data.phase);
    default:
      return false;
  }
}

async function buildAggregate(
  element: WidgetElement,
  round: number,
  responses: WidgetResponse[],
): Promise<WidgetAggregate> {
  // Teachers may practise in a widget; only students count toward the class aggregate.
  const studentIds = await listStudentIds(element.boardId);
  const students = new Set(studentIds);
  return aggregateStats({
    elementId: element.id,
    round,
    kind: element.kind,
    data: element.data,
    expected: studentIds.length,
    responses: responses.filter((response) => students.has(response.userId)),
  });
}

// Responses come straight off the wire, so they are checked structurally before any scoring runs:
// scoring iterates these arrays and would otherwise throw (and 500) on a malformed payload.
const MAX_RESPONSE_ENTRIES = 500;
const MAX_RESPONSE_BYTES = 64 * 1024;

type Fields = Record<string, unknown>;

function isFields(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function checkEntries(value: unknown, field: string): string | null {
  if (!Array.isArray(value)) return `${field} must be an array`;
  return value.length > MAX_RESPONSE_ENTRIES ? `${field} must have at most ${MAX_RESPONSE_ENTRIES} entries` : null;
}

function checkQuizAnswers(questions: readonly QuizQuestion[], answers: unknown): string | null {
  const entriesError = checkEntries(answers, "answers");
  if (entriesError !== null) return entriesError;
  const choiceCount = new Map<Id, number>();
  for (const question of questions) choiceCount.set(question.id, question.choices.length);
  for (const answer of answers as unknown[]) {
    if (!isFields(answer)) return "each answer must be an object";
    const questionId = answer["questionId"];
    if (!isIdentifier(questionId)) return "questionId must be a non-empty string";
    const choiceIndex = answer["choiceIndex"];
    if (!Number.isInteger(choiceIndex) || (choiceIndex as number) < 0) {
      return "choiceIndex must be a non-negative integer";
    }
    const choices = choiceCount.get(questionId);
    if (choices !== undefined && (choiceIndex as number) >= choices) return "choiceIndex is out of range";
  }
  return null;
}

function checkMatches(matches: unknown): string | null {
  const entriesError = checkEntries(matches, "matches");
  if (entriesError !== null) return entriesError;
  for (const match of matches as unknown[]) {
    if (!isFields(match)) return "each match must be an object";
    if (!isIdentifier(match["leftId"]) || !isIdentifier(match["rightId"])) {
      return "match ids must be non-empty strings";
    }
  }
  return null;
}

function checkScrambleResponses(items: unknown): string | null {
  const entriesError = checkEntries(items, "items");
  if (entriesError !== null) return entriesError;
  for (const item of items as unknown[]) {
    if (!isFields(item)) return "each item must be an object";
    if (!isIdentifier(item["itemId"])) return "itemId must be a non-empty string";
    if (typeof item["response"] !== "string") return "response must be a string";
  }
  return null;
}

function checkFillGapsAnswers(template: string, answers: unknown): string | null {
  const entriesError = checkEntries(answers, "answers");
  if (entriesError !== null) return entriesError;
  const blankCount = fillGapsBlanks(template).length;
  for (const answer of answers as unknown[]) {
    if (!isFields(answer)) return "each answer must be an object";
    if (!isIdentifier(answer["blankId"])) return "blankId must be a non-empty string";
    if (typeof answer["response"] !== "string") return "response must be a string";
  }
  void blankCount;
  return null;
}

function validateResponse(element: WidgetElement, payload: WidgetResponsePayload): string | null {
  let serialized: string;
  try {
    serialized = JSON.stringify(payload) ?? "";
  } catch {
    return "response must be JSON-serialisable";
  }
  if (Buffer.byteLength(serialized, "utf8") > MAX_RESPONSE_BYTES) return "response exceeds 64 KB";
  if (element.kind === "quiz" && payload.kind === "quiz") return checkQuizAnswers(element.data.questions, payload.answers);
  if (element.kind === "matching" && payload.kind === "matching") return checkMatches(payload.matches);
  if (element.kind === "scramble" && payload.kind === "scramble") return checkScrambleResponses(payload.items);
  if (element.kind === "fill-gaps" && payload.kind === "fill-gaps") return checkFillGapsAnswers(element.data.template, payload.answers);
  return null;
}

/** Per-answer correctness so a student gets instant feedback without waiting for the teacher. */
function computeVerdict(
  element: WidgetElement,
  payload: WidgetResponsePayload,
  score: { score: number; maxScore: number },
): WidgetVerdict {
  const details: WidgetVerdict["details"] = [];
  switch (element.kind) {
    case "quiz": {
      if (payload.kind !== "quiz") break;
      const byQuestion = new Map<Id, number>();
      for (const answer of payload.answers) byQuestion.set(answer.questionId, answer.choiceIndex);
      for (const question of element.data.questions) {
        const choice = byQuestion.get(question.id);
        if (choice === undefined) continue;
        details.push({ id: question.id, correct: choice === question.correctIndex });
      }
      break;
    }
    case "scramble": {
      if (payload.kind !== "scramble") break;
      const byItem = new Map<Id, string>();
      for (const entry of payload.items) byItem.set(entry.itemId, entry.response);
      for (const item of element.data.items) {
        const response = byItem.get(item.id);
        if (response === undefined) continue;
        details.push({ id: item.id, correct: normalizeAnswer(response) === normalizeAnswer(item.answer) });
      }
      break;
    }
    case "fill-gaps": {
      if (payload.kind !== "fill-gaps") break;
      const byBlank = new Map<Id, string>();
      for (const entry of payload.answers) byBlank.set(entry.blankId, entry.response);
      for (const blank of fillGapsBlanks(element.data.template)) {
        const response = byBlank.get(blank.id);
        if (response === undefined) continue;
        details.push({ id: blank.id, correct: normalizeAnswer(response) === normalizeAnswer(blank.answer) });
      }
      break;
    }
    default:
      break;
  }
  return { score: score.score, maxScore: score.maxScore, details };
}

const MAX_CONTROL_ATTEMPTS = 3;

export async function applyWidgetControl(input: {
  userId: string;
  boardId: string;
  elementId: string;
  action: WidgetAction;
  /** Internal: retry counter for a stale read; callers never pass it. */
  attempt?: number;
}): Promise<{ ok: true; element: Element; rev: number; sideEffect: WidgetSideEffect } | Fail> {
  const attempt = input.attempt ?? 0;
  const found = await findBoardElementAccess({
    boardId: input.boardId,
    elementId: input.elementId,
    userId: input.userId,
  });
  if (!found) return fail("not_found");
  const role = found.role;
  // Everyone may use the widget itself (typing in fill the gaps, flipping a card); structural controls
  // such as reset or question edits stay teacher-only.
  const canControl =
    can(role, "widget:control") ||
    (isInteractiveWidgetAction(input.action.type) && can(role, "widget:respond"));
  if (!canControl) return fail("forbidden");
  if (found.element === null || found.element.deleted) return fail("not_found");
  if (isElementLockedForAll(found.element)) return fail("forbidden");
  if (isElementLocked(found.element) && !can(role, "element:lock")) return fail("forbidden");
  if (!isWidgetKind(found.element.kind)) return fail("validation_error");
  const element = found.element as WidgetElement;

  let result: { data: WidgetData; sideEffect: WidgetSideEffect };
  try {
    result = applyWidgetAction(element.kind, element.data, input.action, { now: Date.now(), rng: Math.random });
  } catch (error) {
    if (error instanceof WidgetActionError) return fail("conflict");
    throw error;
  }

  // Any invalidation of stored answers ("delete-responses" or a reshuffled round) drops that element's responses.
  if (result.sideEffect !== null) await deleteWidgetResponses(element.id);

  const updated = await updateElementAsUser({
    userId: input.userId,
    boardId: input.boardId,
    id: element.id,
    patch: { data: result.data as unknown as Record<string, unknown> },
    baseVersion: element.version,
    viaWidgetAction: true,
  });
  if (!updated.ok) {
    // Another participant (e.g. a second fill-the-gaps typist) wrote between our read and our write. The
    // whole action is re-applied to the fresh row so neither edit is lost; a bounded retry ends the race.
    if (updated.error === "conflict" && attempt < MAX_CONTROL_ATTEMPTS - 1) {
      return applyWidgetControl({ ...input, attempt: attempt + 1 });
    }
    return updated;
  }
  return { ok: true, element: updated.element, rev: updated.rev, sideEffect: result.sideEffect };
}

export async function submitWidgetResponse(input: {
  userId: string;
  boardId: string;
  elementId: string;
  response: WidgetResponsePayload;
}): Promise<{ ok: true; aggregate: WidgetAggregate; verdict: WidgetVerdict; rev: number } | Fail> {
  const found = await findBoardElementAccess({
    boardId: input.boardId,
    elementId: input.elementId,
    userId: input.userId,
  });
  if (!found) return fail("not_found");
  if (!can(found.role, "widget:respond")) return fail("forbidden");
  if (found.element === null || found.element.deleted) return fail("not_found");
  if (isElementLockedForAll(found.element)) return fail("forbidden");
  if (isElementLocked(found.element) && !can(found.role, "element:lock")) return fail("forbidden");
  if (!isWidgetKind(found.element.kind)) return fail("validation_error");
  const element = found.element as WidgetElement;
  const board = found.board;
  if (!input.response || input.response.kind !== element.kind) return fail("validation_error");
  if (!acceptsResponses(element)) return fail("conflict");
  if (validateResponse(element, input.response) !== null) return fail("validation_error");

  let score: { score: number; maxScore: number };
  try {
    score = scoreResponse(element.kind, element.data, input.response);
  } catch (error) {
    if (error instanceof WidgetActionError) return fail("conflict");
    throw error;
  }

  const round = roundOf(element);
  await upsertWidgetResponse({
    elementId: element.id,
    boardId: input.boardId,
    userId: input.userId,
    round,
    payload: input.response,
    score: score.score,
    maxScore: score.maxScore,
    updatedAt: Date.now(),
  });

  const responses = await listWidgetResponses(element.id, round);
  return {
    ok: true,
    aggregate: await buildAggregate(element, round, responses),
    verdict: computeVerdict(element, input.response, score),
    rev: board.rev,
  };
}

export async function getWidgetResponses(
  userId: string,
  boardId: string,
  elementId: string,
): Promise<{ ok: true; responses: WidgetResponse[]; aggregate: WidgetAggregate } | Fail> {
  const found = await findBoardElementAccess({ boardId, elementId, userId });
  if (!found) return fail("not_found");
  const role = found.role;
  if (role === null || !can(role, "board:read")) return fail("forbidden");
  if (found.element === null || found.element.deleted || !isWidgetKind(found.element.kind)) return fail("not_found");
  const widget = found.element as WidgetElement;
  const round = roundOf(widget);
  const all = await listWidgetResponses(widget.id, round);
  const responses = role === "student" ? all.filter((row) => row.userId === userId) : all;
  return { ok: true, responses, aggregate: await buildAggregate(widget, round, all) };
}

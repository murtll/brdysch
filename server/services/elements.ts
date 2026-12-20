import { MAX_ELEMENTS_PER_BOARD } from "../../shared/constants";
import { isElementLocked } from "../../shared/elements";
import { can } from "../../shared/permissions";
import type { Element, ElementKind, ElementPatch } from "../../shared/types";
import { isHexColor, normalizeMarks } from "../../shared/richtext";
import { isWidgetKind, validateWidgetData } from "../../shared/widgets";
import { redactElementForRole as redactForRole } from "./elementView";
import { findBoard } from "../db/boards";
import { countLiveElements, findElement, insertElementRow, listLiveElements, saveElementRow } from "../db/elements";
import { bumpRev } from "../db/index";
import { getMemberRole } from "../db/members";
import type { Role as MemberRole } from "../../shared/types";
import { withTransaction } from "../db/index";
import { ApiError, fail } from "../lib/errors";
import type { Fail } from "../lib/errors";

const MAX_BATCH = 100;
const MAX_DATA_BYTES = 128 * 1024;

// Client-generated ids end up as object keys on the client, so the shape is restricted and the
// prototype-mutating names are refused outright.
const ELEMENT_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

const ELEMENT_KINDS: Record<ElementKind, true> = {
  sticky: true,
  text: true,
  shape: true,
  arrow: true,
  freehand: true,
  image: true,
  audio: true,
  video: true,
  quiz: true,
  flashcards: true,
  wheel: true,
  matching: true,
  scramble: true,
  cloze: true,
  timer: true,
};

const PATCH_KEYS: Record<string, true> = { x: true, y: true, w: true, h: true, z: true, data: true };
const GEOMETRY_KEYS = ["x", "y", "w", "h", "z"] as const;

function isElementKind(value: unknown): value is ElementKind {
  return typeof value === "string" && Object.hasOwn(ELEMENT_KINDS, value);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function dataBytes(data: Record<string, unknown>): number {
  return Buffer.byteLength(JSON.stringify(data), "utf8");
}

function requireFinite(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ApiError("validation_error", `${field} must be a finite number`);
  }
  return value;
}

function validateData(data: unknown, field: string): Record<string, unknown> {
  if (!isPlainObject(data)) throw new ApiError("validation_error", `${field} must be an object`);
  if (dataBytes(data) > MAX_DATA_BYTES) throw new ApiError("validation_error", `${field} exceeds 128 KB`);
  return data;
}

/** Widget data is shaped by the kind's own validator so a malformed payload never reaches storage. */
function validateElementData(kind: ElementKind, data: Record<string, unknown>): void {
  if (!isWidgetKind(kind)) return;
  const problem = validateWidgetData(kind, data);
  if (problem !== null) throw new ApiError("validation_error", `invalid ${kind} data: ${problem}`);
}

/** Text-bearing elements carry runs as `marks`; ranges are clamped, colours must be hex. */
function validateTextData(kind: ElementKind, data: Record<string, unknown>): void {
  if (kind !== "sticky" && kind !== "text") return;
  if (typeof data["text"] !== "string") throw new ApiError("validation_error", "text must be a string");
  if (data["marks"] === undefined) return;
  if (!Array.isArray(data["marks"])) throw new ApiError("validation_error", "marks must be an array");
  const raw = data["marks"] as unknown[];
  if (raw.length > 500) throw new ApiError("validation_error", "too many marks");
  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null) throw new ApiError("validation_error", "mark must be an object");
    const color = (entry as Record<string, unknown>)["color"];
    if (color !== undefined && (typeof color !== "string" || !isHexColor(color))) {
      throw new ApiError("validation_error", "mark colour must be a hex colour");
    }
  }
  data["marks"] = normalizeMarks(data["text"] as string, raw);
  if (kind === "text" && typeof data["color"] === "string" && !isHexColor(data["color"])) {
    throw new ApiError("validation_error", "colour must be a hex colour");
  }
  if (typeof data["textColor"] === "string" && !isHexColor(data["textColor"])) {
    throw new ApiError("validation_error", "text colour must be a hex colour");
  }
}

function assertElementId(value: unknown): asserts value is string {
  if (typeof value !== "string" || !ELEMENT_ID_RE.test(value)) {
    throw new ApiError("validation_error", "id must match [A-Za-z0-9_-]{1,64}");
  }
  // These would land as object keys on the client and poison Object.prototype lookups.
  if (value === "__proto__" || value === "constructor" || value === "prototype") {
    throw new ApiError("validation_error", "id is reserved");
  }
}

/** Client-supplied element → server-authored element: identity, geometry and version are assigned here; rev is stamped after validation. */
async function toNewElement(
  raw: Element,
  scope: { boardId: string; userId: string; now: number; role: MemberRole },
): Promise<Element> {
  assertElementId(raw.id);
  if (!isElementKind(raw.kind)) throw new ApiError("validation_error", "unknown element kind");
  const x = requireFinite(raw.x, "x");
  const y = requireFinite(raw.y, "y");
  const w = requireFinite(raw.w, "w");
  const h = requireFinite(raw.h, "h");
  const z = requireFinite(raw.z, "z");
  if (w <= 0 || h <= 0) throw new ApiError("validation_error", "w and h must be positive");
  const data = validateData(raw.data, "data");
  validateElementData(raw.kind, data);
  validateTextData(raw.kind, data);
  if (!can(scope.role, "element:lock")) delete data["locked"];
  return {
    ...raw,
    x,
    y,
    w,
    h,
    z,
    data,
    boardId: scope.boardId,
    createdBy: scope.userId,
    version: 1,
    rev: 0,
    deleted: false,
    createdAt: scope.now,
    updatedAt: scope.now,
  } as Element;
}

function validatePatch(patch: ElementPatch): ElementPatch {
  if (!isPlainObject(patch)) throw new ApiError("validation_error", "patch must be an object");
  for (const key of Object.keys(patch)) {
    if (!PATCH_KEYS[key]) throw new ApiError("validation_error", `unknown patch field: ${key}`);
  }
  const result: ElementPatch = {};
  for (const key of GEOMETRY_KEYS) {
    const value = patch[key];
    if (value === undefined) continue;
    result[key] = requireFinite(value, key);
  }
  if (result.w !== undefined && result.w <= 0) throw new ApiError("validation_error", "w must be positive");
  if (result.h !== undefined && result.h <= 0) throw new ApiError("validation_error", "h must be positive");
  if (patch.data !== undefined) result.data = validateData(patch.data, "data");
  return result;
}

export async function createElementsAsUser(input: {
  userId: string;
  boardId: string;
  elements: Element[];
}): Promise<{ ok: true; elements: Element[]; rev: number } | Fail> {
  const board = await findBoard(input.boardId);
  if (!board) return fail("not_found");
  const role = await getMemberRole(input.boardId, input.userId);
  if (role === null || !can(role, "element:create")) return fail("forbidden");
  if (!Array.isArray(input.elements) || input.elements.length === 0) return fail("validation_error");
  if (input.elements.length > MAX_BATCH) return fail("validation_error");
  if ((await countLiveElements(input.boardId)) + input.elements.length > MAX_ELEMENTS_PER_BOARD) {
    return fail("board_full");
  }

  const now = Date.now();
  let prepared: Element[];
  try {
    const seen = new Set<string>();
    prepared = [];
    for (const raw of input.elements) {
      const element = await toNewElement(raw, { boardId: input.boardId, userId: input.userId, now, role });
      if (seen.has(element.id) || (await findElement(element.id))) {
        throw new ApiError("conflict", "An element with that id already exists");
      }
      seen.add(element.id);
      prepared.push(element);
    }
  } catch (error) {
    if (error instanceof ApiError) return fail(error.code);
    throw error;
  }

  // The rev bump comes after validation so a rejected batch never advances the board rev.
  return withTransaction(async (client) => {
    const rev = await bumpRev(input.boardId, client);
    const elements = prepared.map((element) => ({ ...element, rev }) as Element);
    for (const element of elements) await insertElementRow(element, client);
    return { ok: true, elements, rev };
  });
}

export async function createElementAsUser(input: {
  userId: string;
  boardId: string;
  element: Element;
}): Promise<{ ok: true; element: Element; rev: number } | Fail> {
  const batch = await createElementsAsUser({ ...input, elements: [input.element] });
  if (!batch.ok) return batch;
  const [element] = batch.elements;
  if (!element) return fail("internal_error");
  return { ok: true, element, rev: batch.rev };
}

export async function updateElementAsUser(input: {
  userId: string;
  boardId: string;
  id: string;
  patch: ElementPatch;
  baseVersion: number;
  /** Internal: the widget action machine already authorised this data change. */
  viaWidgetAction?: boolean;
}): Promise<{ ok: true; element: Element; rev: number; rebased: boolean } | Fail> {
  const board = await findBoard(input.boardId);
  if (!board) return fail("not_found");
  const role = await getMemberRole(input.boardId, input.userId);
  if (!can(role, "element:update")) return fail("forbidden");
  const current = await findElement(input.id);
  if (!current || current.boardId !== input.boardId || current.deleted) return fail("not_found");

  if (isElementLocked(current) && !can(role, "element:lock")) return fail("forbidden");

  let patch: ElementPatch;
  try {
    patch = validatePatch(input.patch);
  } catch (error) {
    if (error instanceof ApiError) return fail(error.code);
    throw error;
  }

  let data = current.data;
  if (patch.data !== undefined) {
    // Only teachers can lock/unlock fragments or drive shared media playback.
    if ("locked" in patch.data && !can(role, "element:lock")) return fail("forbidden");
    if ("playback" in patch.data && !can(role, "widget:control")) return fail("forbidden");
    // Quiz questions, answer keys and other widget markup stay under teacher control
    // (a student's flashcard flip is authorised by applyWidgetControl and marked internal).
    if (isWidgetKind(current.kind) && !input.viaWidgetAction && !can(role, "widget:control")) {
      return fail("forbidden");
    }
    const merged = { ...current.data, ...patch.data };
    try {
      // The shallow merge can break a widget's arrays, so the merged payload is validated as a whole.
      validateElementData(current.kind, validateData(merged, "data"));
      validateTextData(current.kind, merged);
    } catch (error) {
      if (error instanceof ApiError) return fail(error.code);
      throw error;
    }
    data = merged as Element["data"];
  }

  const now = Date.now();
  return withTransaction(async (client) => {
    const rev = await bumpRev(input.boardId, client);
    const next = {
      ...current,
      x: patch.x ?? current.x,
      y: patch.y ?? current.y,
      w: patch.w ?? current.w,
      h: patch.h ?? current.h,
      z: patch.z ?? current.z,
      data,
      version: current.version + 1,
      rev,
      updatedAt: now,
    } as Element;
    await saveElementRow(next, client);
    return { ok: true, element: next, rev, rebased: input.baseVersion !== current.version };
  });
}

export async function deleteElementAsUser(input: {
  userId: string;
  boardId: string;
  id: string;
}): Promise<{ ok: true; id: string; rev: number } | Fail> {
  const board = await findBoard(input.boardId);
  if (!board) return fail("not_found");
  const role = await getMemberRole(input.boardId, input.userId);
  if (!can(role, "element:delete")) return fail("forbidden");
  const current = await findElement(input.id);
  if (!current || current.boardId !== input.boardId || current.deleted) return fail("not_found");
  if (isElementLocked(current) && !can(role, "element:lock")) return fail("forbidden");

  return withTransaction(async (client) => {
    const rev = await bumpRev(input.boardId, client);
    const tombstone = { ...current, deleted: true, version: current.version + 1, rev, updatedAt: Date.now() } as Element;
    await saveElementRow(tombstone, client);
    return { ok: true, id: current.id, rev };
  });
}

export async function listElementsForUser(
  userId: string,
  boardId: string,
): Promise<{ ok: true; rev: number; elements: Element[] } | Fail> {
  const board = await findBoard(boardId);
  if (!board) return fail("not_found");
  const role = await getMemberRole(boardId, userId);
  if (!can(role, "board:read")) return fail("forbidden");
  return {
    ok: true,
    rev: board.rev,
    elements: (await listLiveElements(boardId)).map((element) => redactForRole(element, role)),
  };
}

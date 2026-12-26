import { MAX_ELEMENTS_PER_BOARD } from "../../shared/constants";
import { isElementLocked, isElementLockedForAll, isElementPinned, isElementVisibility } from "../../shared/elements";
import { can } from "../../shared/permissions";
import type { Element, ElementKind, ElementPatch } from "../../shared/types";
import { isColor } from "../../shared/color";
import { isFontFamilyId } from "../../shared/fonts";
import { isHexColor, normalizeLists, normalizeMarks } from "../../shared/richtext";
import { isStrokeDash } from "../../shared/stroke";
import { isWidgetKind, validateWidgetData } from "../../shared/widgets";
import { redactElementForRole as redactForRole } from "./elementView";
import { findBoardAccess } from "../db/boards";
import {
  checkElementCreate,
  deleteElementWithRev,
  findBoardElementAccess,
  findElement,
  insertElementsWithRev,
  listLiveElements,
  updateElementWithRev,
} from "../db/elements";
import type { Role as MemberRole } from "../../shared/types";
import { notifyCardsWidgetDeleted, syncVocabTitleToCards } from "../lib/cardsClient";
import { notifyElementUpdated } from "../realtime/io";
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
  "fill-gaps": true,
  timer: true,
  vocab: true,
};

const PATCH_KEYS: Record<string, true> = { x: true, y: true, w: true, h: true, z: true, data: true, groupId: true };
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

/** Text-bearing elements carry runs as `marks` and list items as `lists`; ranges are clamped, colours must be hex. */
function validateTextData(kind: ElementKind, data: Record<string, unknown>): void {
  if (kind !== "sticky" && kind !== "text" && kind !== "shape") return;
  if (kind === "shape") {
    if (data["text"] !== undefined && typeof data["text"] !== "string") {
      throw new ApiError("validation_error", "text must be a string");
    }
  } else if (typeof data["text"] !== "string") {
    throw new ApiError("validation_error", "text must be a string");
  }
  const textValue = typeof data["text"] === "string" ? data["text"] : "";
  if (data["fontFamily"] !== undefined && !isFontFamilyId(data["fontFamily"])) {
    throw new ApiError("validation_error", "fontFamily must be a known font family");
  }
  const fontSize = data["fontSize"];
  if (
    fontSize !== undefined &&
    (typeof fontSize !== "number" || !Number.isFinite(fontSize) || fontSize <= 0 || fontSize > 400)
  ) {
    throw new ApiError("validation_error", "fontSize must be between 1 and 400");
  }
  const lineHeight = data["lineHeight"];
  if (
    lineHeight !== undefined &&
    (typeof lineHeight !== "number" || !Number.isFinite(lineHeight) || lineHeight < 1 || lineHeight > 4)
  ) {
    throw new ApiError("validation_error", "lineHeight must be between 1 and 4");
  }
  const align = data["align"];
  if (align !== undefined && align !== "left" && align !== "center" && align !== "right") {
    throw new ApiError("validation_error", "align must be left, center or right");
  }
  if (kind === "text" && data["nowrap"] !== undefined && typeof data["nowrap"] !== "boolean") {
    throw new ApiError("validation_error", "nowrap must be a boolean");
  }
  if (data["marks"] !== undefined) {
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
    data["marks"] = normalizeMarks(textValue, raw);
  }
  if (data["lists"] !== undefined) {
    if (!Array.isArray(data["lists"])) throw new ApiError("validation_error", "lists must be an array");
    const rawLists = data["lists"] as unknown[];
    if (rawLists.length > 500) throw new ApiError("validation_error", "too many list items");
    for (const entry of rawLists) {
      if (typeof entry !== "object" || entry === null) throw new ApiError("validation_error", "list entry must be an object");
      const line = (entry as Record<string, unknown>)["line"];
      const type = (entry as Record<string, unknown>)["type"];
      if (typeof line !== "number" || !Number.isInteger(line) || line < 0) {
        throw new ApiError("validation_error", "list line must be a non-negative integer");
      }
      if (type !== "bullet" && type !== "ordered") {
        throw new ApiError("validation_error", "list type must be bullet or ordered");
      }
    }
    data["lists"] = normalizeLists(textValue, rawLists);
  }
  if (kind === "text" && typeof data["color"] === "string" && !isHexColor(data["color"])) {
    throw new ApiError("validation_error", "colour must be a hex colour");
  }
  if (typeof data["textColor"] === "string" && !isHexColor(data["textColor"])) {
    throw new ApiError("validation_error", "text colour must be a hex colour");
  }
  if (data["fill"] !== undefined) {
    if (typeof data["fill"] !== "string" || !isColor(data["fill"])) {
      throw new ApiError("validation_error", "sticky fill must be a hex colour");
    }
    data["fill"] = data["fill"].toLowerCase();
  }
}

/** Shape, arrow and freehand colours travel as hex strings, alpha included. */
function validatePaintData(kind: ElementKind, data: Record<string, unknown>): void {
  if (kind !== "shape" && kind !== "arrow" && kind !== "freehand") return;
  for (const field of kind === "shape" ? (["fill", "stroke"] as const) : (["stroke"] as const)) {
    const value = data[field];
    if (value === undefined) continue;
    if (typeof value !== "string" || !isColor(value)) {
      throw new ApiError("validation_error", `${field} must be a hex colour`);
    }
    data[field] = value.toLowerCase();
  }
}

/** Optional normalised crop of an image element: 0..1 within the source bounds. */
function validateImageData(kind: ElementKind, data: Record<string, unknown>): void {
  if (kind !== "image") return;
  const crop = data["crop"];
  if (crop === undefined) return;
  if (!isPlainObject(crop)) throw new ApiError("validation_error", "crop must be an object");
  for (const field of ["x", "y", "width", "height"] as const) {
    const value = crop[field];
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) {
      throw new ApiError("validation_error", `crop.${field} must be between 0 and 1`);
    }
  }
  const x = crop["x"] as number;
  const y = crop["y"] as number;
  const w = crop["width"] as number;
  const h = crop["height"] as number;
  if (w <= 0 || h <= 0 || x + w > 1.0001 || y + h > 1.0001) {
    throw new ApiError("validation_error", "crop region must fit inside the image");
  }
}

/** Shape fill/stroke can each be switched off; the flags are optional booleans. */
function validateShapeData(kind: ElementKind, data: Record<string, unknown>): void {
  if (kind !== "shape") return;
  for (const field of ["fillEnabled", "strokeEnabled"] as const) {
    if (data[field] !== undefined && typeof data[field] !== "boolean") {
      throw new ApiError("validation_error", `${field} must be a boolean`);
    }
  }
  const radius = data["radius"];
  if (radius !== undefined && (typeof radius !== "number" || !Number.isFinite(radius) || radius < 0 || radius > 200)) {
    throw new ApiError("validation_error", "radius must be between 0 and 200");
  }
}

/** Optional dash style for painted strokes; absent means solid. */
function validateLockFlags(data: Record<string, unknown>): void {
  if (data["locked"] !== undefined && typeof data["locked"] !== "boolean") {
    throw new ApiError("validation_error", "locked must be a boolean");
  }
  if (data["pinned"] !== undefined && typeof data["pinned"] !== "boolean") {
    throw new ApiError("validation_error", "pinned must be a boolean");
  }
  if (data["visibility"] !== undefined && !isElementVisibility(data["visibility"])) {
    throw new ApiError("validation_error", "visibility must be everyone, teacher or locked");
  }
}

const LOCK_META_KEYS = new Set(["visibility", "locked"]);
const TEXT_AUTOSIZE_FIELDS = [
  "text",
  "marks",
  "lists",
  "fontSize",
  "lineHeight",
  "fontFamily",
  "shape",
  "strokeWidth",
  "nowrap",
] as const;

function isVisibilityOnlyPatch(patch: ElementPatch): boolean {
  if (
    patch.x !== undefined ||
    patch.y !== undefined ||
    patch.w !== undefined ||
    patch.h !== undefined ||
    patch.z !== undefined ||
    patch.groupId !== undefined
  ) {
    return false;
  }
  if (patch.data === undefined) return false;
  const keys = Object.keys(patch.data);
  return keys.length > 0 && keys.every((key) => LOCK_META_KEYS.has(key));
}

function isAllowedWhilePinned(current: Element, patch: ElementPatch): boolean {
  if (patch.data && patch.data["pinned"] === false) return true;
  if (patch.x !== undefined || patch.y !== undefined) return false;
  if (patch.data && "points" in patch.data) return false;
  if (patch.w !== undefined || patch.h !== undefined) {
    if ((current.kind !== "text" && current.kind !== "shape") || patch.data === undefined) return false;
    return TEXT_AUTOSIZE_FIELDS.some((field) => field in patch.data!);
  }
  return true;
}

function validateStrokeData(kind: ElementKind, data: Record<string, unknown>): void {
  if (kind !== "shape" && kind !== "arrow" && kind !== "freehand") return;
  if (data["strokeDash"] !== undefined && !isStrokeDash(data["strokeDash"])) {
    throw new ApiError("validation_error", "strokeDash must be solid, dashed or dotted");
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

/** Optional group membership: a valid id, or null/absent for ungrouped. */
function normalizeGroupId(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string" || !ELEMENT_ID_RE.test(value)) {
    throw new ApiError("validation_error", "groupId must match [A-Za-z0-9_-]{1,64}");
  }
  if (value === "__proto__" || value === "constructor" || value === "prototype") {
    throw new ApiError("validation_error", "groupId is reserved");
  }
  return value;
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
  validatePaintData(raw.kind, data);
  validateShapeData(raw.kind, data);
  validateStrokeData(raw.kind, data);
  validateImageData(raw.kind, data);
  validateLockFlags(data);
  if (!can(scope.role, "element:lock")) {
    delete data["locked"];
    delete data["visibility"];
    delete data["pinned"];
  }
  const groupId = normalizeGroupId(raw.groupId);
  const { groupId: _rawGroupId, ...rest } = raw as Element & { groupId?: unknown };
  return {
    ...rest,
    x,
    y,
    w,
    h,
    z,
    data,
    ...(groupId === undefined ? {} : { groupId }),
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
  if (patch.groupId !== undefined) {
    const groupId = normalizeGroupId(patch.groupId);
    result.groupId = groupId ?? null;
  }
  return result;
}

export async function createElementsAsUser(input: {
  userId: string;
  boardId: string;
  elements: Element[];
}): Promise<{ ok: true; elements: Element[]; rev: number } | Fail> {
  const access = await findBoardAccess(input.boardId, input.userId);
  if (!access) return fail("not_found");
  const role = access.role;
  if (role === null || !can(role, "element:create")) return fail("forbidden");
  if (!Array.isArray(input.elements) || input.elements.length === 0) return fail("validation_error");
  if (input.elements.length > MAX_BATCH) return fail("validation_error");

  // Element ids are read before validation only for the conflict probe; malformed ids still fail below.
  const rawIds = input.elements
    .map((raw) => (isPlainObject(raw) ? (raw as Record<string, unknown>)["id"] : undefined))
    .filter((id): id is string => typeof id === "string");
  const { live, taken } = await checkElementCreate(input.boardId, rawIds);
  if (live + input.elements.length > MAX_ELEMENTS_PER_BOARD) return fail("board_full");

  const now = Date.now();
  let prepared: Element[];
  try {
    const takenSet = new Set(taken);
    const seen = new Set<string>();
    prepared = [];
    for (const raw of input.elements) {
      const element = await toNewElement(raw, { boardId: input.boardId, userId: input.userId, now, role });
      if (seen.has(element.id) || takenSet.has(element.id)) {
        throw new ApiError("conflict", "An element with that id already exists");
      }
      seen.add(element.id);
      prepared.push(element);
    }
  } catch (error) {
    if (error instanceof ApiError) return fail(error.code);
    throw error;
  }

  // Insert + rev bump is one statement, and it runs only after validation so a rejected batch never advances rev.
  let rev: number | null;
  try {
    rev = await insertElementsWithRev({ boardId: input.boardId, userId: input.userId, elements: prepared, now });
  } catch (error) {
    // A concurrent batch took one of the ids between the probe and the insert.
    if ((error as { code?: string } | null)?.code === "23505") return fail("conflict");
    throw error;
  }
  if (rev === null) return fail("not_found");
  const elements = prepared.map((element) => ({ ...element, rev }) as Element);
  return { ok: true, elements, rev };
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

const MAX_UPDATE_ATTEMPTS = 3;

/**
 * Last-write-wins update: the patch is merged against the current row and written with a
 * compare-and-swap on `version`, retrying when another writer landed in between so neither
 * mutation is lost. `rebased` reports whether the caller's `baseVersion` was already stale.
 */
export async function updateElementAsUser(input: {
  userId: string;
  boardId: string;
  id: string;
  patch: ElementPatch;
  baseVersion: number;
  /** Internal: the widget action machine already authorised this data change. */
  viaWidgetAction?: boolean;
}): Promise<{ ok: true; element: Element; rev: number; rebased: boolean } | Fail> {
  // A widget action carries the full recomputed data from its own read; a blind retry here would
  // overwrite a concurrent change with that stale snapshot. The caller re-applies the action instead.
  const attempts = input.viaWidgetAction ? 1 : MAX_UPDATE_ATTEMPTS;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const result = await updateElementOnce(input);
    if (result.kind === "retry") continue;
    return result.value;
  }
  return fail("conflict");
}

type UpdateOnceResult =
  | { kind: "done"; value: { ok: true; element: Element; rev: number; rebased: boolean } | Fail }
  | { kind: "retry" };

async function updateElementOnce(input: {
  userId: string;
  boardId: string;
  id: string;
  patch: ElementPatch;
  baseVersion: number;
  viaWidgetAction?: boolean;
}): Promise<UpdateOnceResult> {
  // Board, role and element in one query: the hot path (drag patches at DRAG_PATCH_MS) spends two round trips total.
  const found = await findBoardElementAccess({ boardId: input.boardId, elementId: input.id, userId: input.userId });
  if (!found) return { kind: "done", value: fail("not_found") };
  const role = found.role;
  // Role is checked before row state, so a non-member cannot probe which element ids exist.
  if (!can(role, "element:update")) return { kind: "done", value: fail("forbidden") };
  if (found.element === null) return { kind: "done", value: fail("not_found") };
  const current = found.element;

  if (isElementLocked(current) && !can(role, "element:lock")) return { kind: "done", value: fail("forbidden") };

  let patch: ElementPatch;
  try {
    patch = validatePatch(input.patch);
  } catch (error) {
    if (error instanceof ApiError) return { kind: "done", value: fail(error.code) };
    throw error;
  }

  if (isElementLockedForAll(current) && !isVisibilityOnlyPatch(patch)) {
    return { kind: "done", value: fail("forbidden") };
  }
  if (isElementPinned(current) && !isAllowedWhilePinned(current, patch)) {
    return { kind: "done", value: fail("forbidden") };
  }

  let data = current.data;
  if (patch.data !== undefined) {
    // Only teachers can lock/unlock fragments, pin positions or drive shared media playback.
    if (
      ("locked" in patch.data || "visibility" in patch.data || "pinned" in patch.data) &&
      !can(role, "element:lock")
    ) {
      return { kind: "done", value: fail("forbidden") };
    }
    if ("playback" in patch.data && !can(role, "widget:control")) return { kind: "done", value: fail("forbidden") };
    // Quiz questions, answer keys and other widget markup stay under teacher control
    // (a student's flashcard flip is authorised by applyWidgetControl and marked internal).
    if (isWidgetKind(current.kind) && !input.viaWidgetAction && !can(role, "widget:control")) {
      return { kind: "done", value: fail("forbidden") };
    }
    const merged = { ...current.data, ...patch.data } as Record<string, unknown>;
    if ("visibility" in patch.data && !("locked" in patch.data)) {
      merged["locked"] = merged["visibility"] !== "everyone";
    } else if ("locked" in patch.data && !("visibility" in patch.data)) {
      if (patch.data["locked"] === false && "visibility" in current.data) {
        merged["visibility"] = "everyone";
      } else if (patch.data["locked"] === true && (current.data as Record<string, unknown>)["visibility"] === "everyone") {
        merged["visibility"] = "teacher";
      }
    }
    try {
      // The shallow merge can break a widget's arrays, so the merged payload is validated as a whole.
      validateElementData(current.kind, validateData(merged, "data"));
      validateTextData(current.kind, merged);
      validatePaintData(current.kind, merged);
      validateShapeData(current.kind, merged);
      validateStrokeData(current.kind, merged);
      validateImageData(current.kind, merged);
      validateLockFlags(merged);
    } catch (error) {
      if (error instanceof ApiError) return { kind: "done", value: fail(error.code) };
      throw error;
    }
    data = merged as Element["data"];
  }

  const now = Date.now();
  const next = {
    ...current,
    x: patch.x ?? current.x,
    y: patch.y ?? current.y,
    w: patch.w ?? current.w,
    h: patch.h ?? current.h,
    z: patch.z ?? current.z,
    data,
    version: current.version + 1,
    rev: 0,
    updatedAt: now,
  } as Element;
  if (patch.groupId !== undefined) {
    if (patch.groupId === null) delete next.groupId;
    else next.groupId = patch.groupId;
  }
  // A widget action is computed from its own read: only the version it read may be overwritten,
  // otherwise its stale snapshot would replace a concurrent edit and still pass the CAS.
  if (input.viaWidgetAction && current.version !== input.baseVersion) {
    return { kind: "done", value: fail("conflict") };
  }
  const rev = await updateElementWithRev(next, current.version);
  if (rev === null) {
    // Either the row vanished or another writer bumped it; re-read to tell the two apart.
    const latest = await findElement(current.id);
    if (latest === null || latest.deleted) return { kind: "done", value: fail("not_found") };
    if (input.viaWidgetAction) return { kind: "done", value: fail("conflict") };
    return { kind: "retry" };
  }
  if (
    next.kind === "vocab" &&
    current.kind === "vocab" &&
    next.data.title !== current.data.title
  ) {
    void syncVocabTitleToCards(input.boardId, next.id, next.data.title, found.board.title);
  }
  return {
    kind: "done",
    value: { ok: true, element: { ...next, rev } as Element, rev, rebased: input.baseVersion !== current.version },
  };
}

export async function deleteElementAsUser(input: {
  userId: string;
  boardId: string;
  id: string;
}): Promise<{ ok: true; id: string; rev: number } | Fail> {
  const found = await findBoardElementAccess({ boardId: input.boardId, elementId: input.id, userId: input.userId });
  if (!found) return fail("not_found");
  const role = found.role;
  if (!can(role, "element:delete")) return fail("forbidden");
  if (found.element === null) return fail("not_found");
  const current = found.element;
  if (isElementLocked(current) && !can(role, "element:lock")) return fail("forbidden");
  if (isElementLockedForAll(current) || isElementPinned(current)) return fail("forbidden");

  const rev = await deleteElementWithRev({ id: current.id, boardId: input.boardId, now: Date.now() });
  if (rev === null) return fail("not_found");
  if (current.kind === "vocab") void notifyCardsWidgetDeleted(input.boardId, current.id);
  return { ok: true, id: current.id, rev };
}

export async function listElementsForUser(
  userId: string,
  boardId: string,
): Promise<{ ok: true; rev: number; elements: Element[] } | Fail> {
  const access = await findBoardAccess(boardId, userId);
  if (!access) return fail("not_found");
  if (!can(access.role, "board:read")) return fail("forbidden");
  return {
    ok: true,
    rev: access.board.rev,
    elements: (await listLiveElements(boardId)).map((element) => redactForRole(element, access.role)),
  };
}

export async function bumpVocabSyncRev(boardId: string, elementId: string, title?: string): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const current = await findElement(elementId);
    if (!current || current.boardId !== boardId || current.deleted || current.kind !== "vocab") return;
    const now = Date.now();
    const next: Element = {
      ...current,
      data: {
        title: title !== undefined ? title : current.data.title,
        syncRev: (current.data.syncRev ?? 0) + 1,
      },
      version: current.version + 1,
      updatedAt: now,
    };
    const rev = await updateElementWithRev(next, current.version);
    if (rev !== null) {
      notifyElementUpdated(boardId, { ...next, rev }, rev);
      return;
    }
  }
}

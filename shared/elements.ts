// Element construction, geometry clamping and patch application. Pure, no DOM.

import {
  ellipseContourWithinRect,
  pointsBounds,
  polylineWithinRect,
  rectsIntersect,
  roundedRectContourWithinRect,
  segmentWithinRect,
  type Rect,
} from "./canvas";
import { colorAlpha } from "./color";
import { Z_BASE } from "./constants";
import { createTableData, defaultTableSize } from "./table";
import { createWidgetData } from "./widgets";
import type { ApiErrorCode, Element, ElementKind, ElementPatch, ElementVisibility, Id, ShapeElement } from "./types";

export const MIN_SIZE: Record<ElementKind, { w: number; h: number }> = {
  sticky: { w: 60, h: 60 },
  text: { w: 12, h: 8 },
  shape: { w: 20, h: 20 },
  table: { w: 40, h: 28 },
  arrow: { w: 8, h: 8 },
  freehand: { w: 4, h: 4 },
  image: { w: 40, h: 40 },
  audio: { w: 240, h: 96 },
  video: { w: 160, h: 90 },
  quiz: { w: 360, h: 300 },
  flashcards: { w: 300, h: 220 },
  wheel: { w: 360, h: 420 },
  matching: { w: 420, h: 340 },
  scramble: { w: 380, h: 260 },
  "fill-gaps": { w: 420, h: 260 },
  timer: { w: 240, h: 140 },
};

// arrow/freehand start at their points' bounding box; the degenerate default is the minimum.
export const DEFAULT_SIZE: Record<ElementKind, { w: number; h: number }> = {
  sticky: { w: 200, h: 200 },
  text: { w: 40, h: 22 },
  shape: { w: 160, h: 160 },
  table: { w: 360, h: 132 },
  arrow: { w: 8, h: 8 },
  freehand: { w: 4, h: 4 },
  image: { w: 320, h: 240 },
  audio: { w: 320, h: 96 },
  video: { w: 480, h: 270 },
  quiz: { w: 420, h: 360 },
  flashcards: { w: 320, h: 260 },
  wheel: { w: 460, h: 520 },
  matching: { w: 460, h: 380 },
  scramble: { w: 400, h: 300 },
  "fill-gaps": { w: 460, h: 300 },
  timer: { w: 260, h: 160 },
};

export const BASE_TEXT_FONT_SIZE = 16;
const MAX_TEXT_FONT_SIZE = 400;
const IMAGE_DEFAULT_WIDTH = 320;
const DUPLICATE_OFFSET = 16;
const MAX_DATA_BYTES = 128 * 1024;
const PATCH_KEYS: Record<string, true> = { x: true, y: true, w: true, h: true, z: true, data: true, groupId: true };
const GROUP_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const RESERVED_IDS = new Set(["__proto__", "constructor", "prototype"]);

function defaultData(kind: ElementKind): Element["data"] {
  switch (kind) {
    case "sticky":
      return { text: "", color: "yellow", marks: [] };
    case "text":
      return { text: "", fontSize: BASE_TEXT_FONT_SIZE, align: "left", color: "#111827", marks: [] };
    case "shape":
      return { shape: "rect", fill: "#ffffff", stroke: "#111827", strokeWidth: 2 };
    case "table":
      return createTableData();
    case "arrow":
      return { points: [], stroke: "#111827", strokeWidth: 2, arrowhead: "end" };
    case "freehand":
      return { points: [], stroke: "#111827", strokeWidth: 2 };
    case "image":
      return { uploadId: "", url: "", naturalW: IMAGE_DEFAULT_WIDTH, naturalH: 240, alt: "" };
    case "audio":
    case "video":
      return { uploadId: "", url: "", title: "", durationMs: 0, source: "upload" };
    default:
      // `kind` is a WidgetKind here; widget defaults live in shared/widgets.ts.
      return createWidgetData(kind);
  }
}

function numberList(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return value.filter((n): n is number => typeof n === "number" && Number.isFinite(n));
}

function numberAt(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function resolveSize(
  kind: ElementKind,
  data: Record<string, unknown>,
  w: number | undefined,
  h: number | undefined,
): { w: number; h: number } {
  if (kind === "arrow" || kind === "freehand") {
    const bounds = pointsBounds(numberList(data["points"]));
    return clampSize(kind, w ?? bounds.w, h ?? bounds.h);
  }
  if (kind === "image") {
    const naturalW = numberAt(data["naturalW"]);
    const naturalH = numberAt(data["naturalH"]);
    const width = w ?? DEFAULT_SIZE.image.w;
    const height =
      h ?? (naturalW !== null && naturalW > 0 && naturalH !== null ? (width * naturalH) / naturalW : DEFAULT_SIZE.image.h);
    return clampSize(kind, width, height);
  }
  if (kind === "text") {
    // A new text box starts one line tall, matching the font's line box.
    const fontSize = numberAt(data["fontSize"]) ?? BASE_TEXT_FONT_SIZE;
    const lineHeight = numberAt(data["lineHeight"]) ?? 1.35;
    return clampSize(kind, w ?? DEFAULT_SIZE.text.w, h ?? Math.ceil(fontSize * lineHeight));
  }
  if (kind === "table") {
    const rows = numberAt(data["rows"]) ?? 3;
    const cols = numberAt(data["cols"]) ?? 3;
    const def = defaultTableSize(rows, cols);
    return clampSize(kind, w ?? def.w, h ?? def.h);
  }
  const fallback = DEFAULT_SIZE[kind];
  return clampSize(kind, w ?? fallback.w, h ?? fallback.h);
}

function clampSize(kind: ElementKind, w: number, h: number): { w: number; h: number } {
  const min = MIN_SIZE[kind];
  return {
    w: Number.isFinite(w) ? Math.max(min.w, w) : min.w,
    h: Number.isFinite(h) ? Math.max(min.h, h) : min.h,
  };
}

export function clampGeometry(
  kind: ElementKind,
  g: { x: number; y: number; w: number; h: number },
): Rect {
  const size = clampSize(kind, g.w, g.h);
  return {
    x: Number.isFinite(g.x) ? g.x : 0,
    y: Number.isFinite(g.y) ? g.y : 0,
    w: size.w,
    h: size.h,
  };
}

export interface CreateElementOptions {
  id: Id;
  boardId: Id;
  createdBy: Id;
  x: number;
  y: number;
  z?: number;
  w?: number;
  h?: number;
  now?: number;
  data?: Record<string, unknown>;
}

export function createElement(kind: ElementKind, opts: CreateElementOptions): Element {
  const now = opts.now ?? Date.now();
  const defaults = defaultData(kind);
  const data = { ...(defaults as Record<string, unknown>), ...(opts.data ?? {}) };
  const size = resolveSize(kind, data, opts.w, opts.h);
  return {
    id: opts.id,
    boardId: opts.boardId,
    kind,
    x: opts.x,
    y: opts.y,
    w: size.w,
    h: size.h,
    z: opts.z ?? Z_BASE,
    createdBy: opts.createdBy,
    version: 1,
    rev: 0,
    deleted: false,
    createdAt: now,
    updatedAt: now,
    data,
  } as Element;
}

export type PatchValidation =
  | { ok: true }
  | { ok: false; error: ApiErrorCode; message: string };

function invalid(message: string): PatchValidation {
  return { ok: false, error: "validation_error", message };
}

export function validatePatch(patch: unknown): PatchValidation {
  if (typeof patch !== "object" || patch === null || Array.isArray(patch)) {
    return invalid("patch must be an object");
  }
  const record = patch as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (PATCH_KEYS[key] !== true) return invalid(`unknown patch field: ${key}`);
  }
  for (const key of ["x", "y", "w", "h"] as const) {
    const value = record[key];
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return invalid(`${key} must be a finite number`);
    }
  }
  const z = record["z"];
  if (z !== undefined && (typeof z !== "number" || !Number.isInteger(z))) {
    return invalid("z must be an integer");
  }
  const groupId = record["groupId"];
  if (groupId !== undefined && groupId !== null) {
    if (typeof groupId !== "string" || !GROUP_ID_RE.test(groupId) || RESERVED_IDS.has(groupId)) {
      return invalid("groupId must match [A-Za-z0-9_-]{1,64}");
    }
  }
  const data = record["data"];
  if (data !== undefined) {
    if (typeof data !== "object" || data === null || Array.isArray(data)) {
      return invalid("data must be an object");
    }
    let serialised: string;
    try {
      serialised = JSON.stringify(data) ?? "";
    } catch {
      return invalid("data must be JSON-serialisable");
    }
    if (new TextEncoder().encode(serialised).length > MAX_DATA_BYTES) {
      return invalid("data exceeds 128 KB");
    }
    const locked = (data as Record<string, unknown>)["locked"];
    if (locked !== undefined && typeof locked !== "boolean") {
      return invalid("locked must be a boolean");
    }
    const pinned = (data as Record<string, unknown>)["pinned"];
    if (pinned !== undefined && typeof pinned !== "boolean") {
      return invalid("pinned must be a boolean");
    }
    const visibility = (data as Record<string, unknown>)["visibility"];
    if (visibility !== undefined && visibility !== "everyone" && visibility !== "teacher" && visibility !== "locked") {
      return invalid("visibility must be everyone, teacher or locked");
    }
  }
  return { ok: true };
}

export function isElementVisibility(value: unknown): value is ElementVisibility {
  return value === "everyone" || value === "teacher" || value === "locked";
}

/**
 * Visibility level of an element:
 * - "everyone": visible and interactive for everyone
 * - "teacher": hidden/blurred for students; teachers see and edit normally
 * - "locked": hidden/blurred for everyone (teachers included); only teachers can select & unlock
 */
export function elementVisibility(element: Pick<Element, "data">): ElementVisibility {
  const data = element.data as Record<string, unknown>;
  if (isElementVisibility(data["visibility"])) return data["visibility"];
  return data["locked"] === true ? "teacher" : "everyone";
}

/** True when the element is hidden from students ("teacher" or "locked"). */
export function isElementLocked(element: Pick<Element, "data">): boolean {
  return elementVisibility(element) !== "everyone";
}

/** True when the element is locked for everyone, teachers included. */
export function isElementLockedForAll(element: Pick<Element, "data">): boolean {
  return elementVisibility(element) === "locked";
}

/** True when the element is locked against accidental movement or resizing on the board. */
export function isElementPinned(element: Pick<Element, "data">): boolean {
  return (element.data as Record<string, unknown>)["pinned"] === true;
}

export function lockPatch(locked: boolean): ElementPatch {
  return { data: { locked, visibility: locked ? "teacher" : "everyone" } };
}

export function visibilityPatch(visibility: ElementVisibility): ElementPatch {
  return { data: { visibility, locked: visibility !== "everyone" } };
}

export function pinPatch(pinned: boolean): ElementPatch {
  return { data: { pinned } };
}

// Shallow-merges `data`, applies `z` and clamps geometry; identity/version fields are untouched.
export function applyPatch(element: Element, patch: ElementPatch): Element {
  const geometry = clampGeometry(element.kind, {
    x: patch.x ?? element.x,
    y: patch.y ?? element.y,
    w: patch.w ?? element.w,
    h: patch.h ?? element.h,
  });
  const next = {
    ...element,
    ...geometry,
    z: patch.z ?? element.z,
    data: patch.data ? { ...(element.data as Record<string, unknown>), ...patch.data } : element.data,
  } as Element;
  if (patch.groupId === undefined) return next;
  if (patch.groupId === null) {
    delete next.groupId;
    return next;
  }
  return { ...next, groupId: patch.groupId };
}

export function nextZ(elements: readonly Element[]): number {
  let max = Z_BASE - 1;
  for (const element of elements) if (element.z > max) max = element.z;
  return max + 1;
}

export function sortByZ(elements: readonly Element[]): Element[] {
  return [...elements].sort((a, b) => {
    if (a.z !== b.z) return a.z - b.z;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

export interface DuplicateOptions {
  id: Id;
  createdBy?: Id;
  z?: number;
  now?: number;
}

export function duplicateElement(element: Element, opts: DuplicateOptions): Element {
  const now = opts.now ?? Date.now();
  return {
    ...element,
    id: opts.id,
    x: element.x + DUPLICATE_OFFSET,
    y: element.y + DUPLICATE_OFFSET,
    z: opts.z ?? element.z + 1,
    createdBy: opts.createdBy ?? element.createdBy,
    version: 1,
    rev: 0,
    deleted: false,
    createdAt: now,
    updatedAt: now,
    data: structuredClone(element.data),
  } as Element;
}

export function defaultTextFontSizeForZoom(zoom: number): number {
  const k = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return Math.max(1, Math.min(MAX_TEXT_FONT_SIZE, Math.round(BASE_TEXT_FONT_SIZE / k)));
}

/** True when a shape paints a visible interior fill (not switched off and non-zero alpha). */
export function shapeHasFill(data: Pick<ShapeElement["data"], "fillEnabled" | "fill">): boolean {
  if (data.fillEnabled === false) return false;
  if (data.fill === "none" || data.fill === "transparent") return false;
  return colorAlpha(data.fill) > 0;
}

/** Elements whose interior must stay click-through so only their contour catches pointer events. */
export function isContourOnlyElement(element: Pick<Element, "kind" | "data">): boolean {
  if (element.kind === "arrow" || element.kind === "freehand") return true;
  if (element.kind === "shape") return !shapeHasFill((element as ShapeElement).data);
  return false;
}

/** Resolves SVG corner radius in world px from percentage (0..100% of half min side) or legacy px. */
export function shapeCornerRadiusPx(
  data: Pick<ShapeElement["data"], "radius" | "radiusUnit">,
  innerW: number,
  innerH: number,
): number {
  const maxRx = Math.min(innerW, innerH) / 2;
  if (maxRx <= 0) return 0;
  const raw = data.radius ?? 0;
  if (raw <= 0) return 0;
  if (data.radiusUnit === "percent") {
    return Math.min(maxRx, (Math.min(100, raw) / 100) * maxRx);
  }
  return Math.min(raw, maxRx);
}

function shapeContourIntersectsRect(element: ShapeElement, rect: Rect): boolean {
  const { shape, strokeWidth, strokeEnabled } = element.data;
  const hasStroke = strokeEnabled !== false && strokeWidth > 0;
  const pad = hasStroke ? strokeWidth / 2 : 1;
  const w = Math.max(1, element.w);
  const h = Math.max(1, element.h);
  if (
    element.x - pad > rect.x + rect.w ||
    rect.x > element.x + w + pad ||
    element.y - pad > rect.y + rect.h ||
    rect.y > element.y + h + pad
  ) {
    return false;
  }
  const inset = Math.min(strokeWidth / 2, Math.min(w, h) / 2);
  const innerW = Math.max(0, w - inset * 2);
  const innerH = Math.max(0, h - inset * 2);
  switch (shape) {
    case "rect":
      return roundedRectContourWithinRect(
        element.x + inset,
        element.y + inset,
        innerW,
        innerH,
        shapeCornerRadiusPx(element.data, innerW, innerH),
        rect,
        pad,
      );
    case "ellipse":
      return ellipseContourWithinRect(
        element.x + w / 2,
        element.y + h / 2,
        innerW / 2,
        innerH / 2,
        rect,
        pad,
      );
    case "triangle": {
      const top = { x: element.x + w / 2, y: element.y + inset };
      const br = { x: element.x + w - inset, y: element.y + h - inset };
      const bl = { x: element.x + inset, y: element.y + h - inset };
      return (
        segmentWithinRect(top, br, rect, pad) ||
        segmentWithinRect(br, bl, rect, pad) ||
        segmentWithinRect(bl, top, rect, pad)
      );
    }
    case "diamond": {
      const top = { x: element.x + w / 2, y: element.y + inset };
      const right = { x: element.x + w - inset, y: element.y + h / 2 };
      const bottom = { x: element.x + w / 2, y: element.y + h - inset };
      const left = { x: element.x + inset, y: element.y + h / 2 };
      return (
        segmentWithinRect(top, right, rect, pad) ||
        segmentWithinRect(right, bottom, rect, pad) ||
        segmentWithinRect(bottom, left, rect, pad) ||
        segmentWithinRect(left, top, rect, pad)
      );
    }
  }
}

/** Marquee hit-test: contour-only elements only match when the marquee touches or encloses their stroke. */
export function elementIntersectsMarquee(
  element: Element,
  rect: Rect,
  canSeeLocked: boolean,
): boolean {
  if (isElementLockedForAll(element) && canSeeLocked) {
    return rectsIntersect(element, rect);
  }
  if (element.kind === "shape" && !shapeHasFill(element.data)) {
    return shapeContourIntersectsRect(element, rect);
  }
  if (element.kind === "arrow" && element.data.points.length >= 4) {
    const pts = element.data.points;
    const pad = Math.max(0.5, element.data.strokeWidth / 2);
    return segmentWithinRect(
      { x: element.x + (pts[0] ?? 0), y: element.y + (pts[1] ?? 0) },
      { x: element.x + (pts[2] ?? 0), y: element.y + (pts[3] ?? 0) },
      rect,
      pad,
    );
  }
  if (element.kind === "freehand" && element.data.points.length >= 2) {
    const pad = Math.max(0.5, element.data.strokeWidth / 2);
    return polylineWithinRect(element.x, element.y, element.data.points, rect, pad);
  }
  return rectsIntersect(element, rect);
}

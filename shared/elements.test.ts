import { describe, expect, it } from "vitest";
import {
  DEFAULT_SIZE,
  MIN_SIZE,
  applyPatch,
  clampGeometry,
  createElement,
  defaultTextFontSizeForZoom,
  duplicateElement,
  elementIntersectsMarquee,
  elementVisibility,
  isElementLocked,
  isElementLockedForAll,
  isContourOnlyElement,
  isElementPinned,
  nextZ,
  shapeCornerRadiusPx,
  pinPatch,
  shapeHasFill,
  visibilityPatch,
  sortByZ,
  validatePatch,
  type CreateElementOptions,
} from "./elements";
import { createWidgetData } from "./widgets";
import type { Element, ElementKind } from "./types";
import { Z_BASE } from "./constants";

const BASE: CreateElementOptions = {
  id: "el-1",
  boardId: "board-1",
  createdBy: "user-1",
  x: 24,
  y: 48,
  z: 7,
  now: 1_700_000_000_000,
};

function make(kind: ElementKind, overrides: Partial<CreateElementOptions> = {}): Element {
  return createElement(kind, { ...BASE, ...overrides });
}

describe("createElement", () => {
  it("stamps identity, version and lifecycle defaults", () => {
    const el = make("sticky");
    expect(el.id).toBe("el-1");
    expect(el.boardId).toBe("board-1");
    expect(el.createdBy).toBe("user-1");
    expect(el.kind).toBe("sticky");
    expect(el.x).toBe(24);
    expect(el.y).toBe(48);
    expect(el.z).toBe(7);
    expect(el.version).toBe(1);
    expect(el.rev).toBe(0);
    expect(el.deleted).toBe(false);
    expect(el.createdAt).toBe(1_700_000_000_000);
    expect(el.updatedAt).toBe(1_700_000_000_000);
  });

  it("applies kind-correct size and data defaults", () => {
    const sticky = make("sticky");
    expect({ w: sticky.w, h: sticky.h }).toEqual({ w: 200, h: 200 });
    expect(sticky.data).toEqual({ text: "", color: "yellow", marks: [] });

    const text = make("text");
    // New text boxes start at the auto-width minimum and one 16px line tall (16 × 1.35).
    expect({ w: text.w, h: text.h }).toEqual({ w: 40, h: 22 });
    expect(text.data).toMatchObject({ fontSize: 16, align: "left", text: "", marks: [] });

    const shape = make("shape");
    expect({ w: shape.w, h: shape.h }).toEqual({ w: 160, h: 160 });
    expect(shape.data).toMatchObject({ shape: "rect", strokeWidth: 2 });

    const arrow = make("arrow");
    expect(arrow.data).toMatchObject({ points: [], arrowhead: "end" });
    expect({ w: arrow.w, h: arrow.h }).toEqual({ w: 8, h: 8 });

    const freehand = make("freehand");
    expect({ w: freehand.w, h: freehand.h }).toEqual({ w: 4, h: 4 });

    const audio = make("audio");
    expect({ w: audio.w, h: audio.h }).toEqual({ w: 320, h: 96 });
    expect(audio.data).toMatchObject({ source: "upload", durationMs: 0 });

    const video = make("video");
    expect({ w: video.w, h: video.h }).toEqual({ w: 480, h: 270 });

    const timer = make("timer");
    expect({ w: timer.w, h: timer.h }).toEqual({ w: 260, h: 160 });
    expect(timer.data).toEqual(createWidgetData("timer"));
    expect(make("quiz").data).toMatchObject({ phase: "running", currentIndex: 0 });
  });

  it("derives arrow and freehand geometry from their points", () => {
    const arrow = make("arrow", { data: { points: [0, 0, 120, 64] } });
    expect({ w: arrow.w, h: arrow.h }).toEqual({ w: 120, h: 64 });
    const flat = make("freehand", { data: { points: [0, 0, 40, 0] } });
    expect({ w: flat.w, h: flat.h }).toEqual({ w: 40, h: 4 });
  });

  it("derives image height from the natural aspect at 320 wide", () => {
    const image = make("image", { data: { uploadId: "u1", url: "/uploads/u1.png", naturalW: 800, naturalH: 600 } });
    expect(image.w).toBe(320);
    expect(image.h).toBe(240);
    const tall = make("image", { data: { naturalW: 400, naturalH: 1200 } });
    expect(tall.h).toBe(960);
  });

  it("merges seed data over the defaults", () => {
    const sticky = make("sticky", { data: { text: "Hello", color: "blue" } });
    expect(sticky.data).toEqual({ text: "Hello", color: "blue", marks: [] });
  });

  it("respects explicit geometry and clamps it to the kind minimum", () => {
    expect(make("sticky", { w: 400, h: 300 })).toMatchObject({ w: 400, h: 300 });
    expect(make("sticky", { w: 10, h: 10 })).toMatchObject({ w: 60, h: 60 });
  });

  it("defaults z to Z_BASE and continues above existing elements", () => {
    expect(make("sticky", { z: undefined }).z).toBe(Z_BASE);
    const existing = [make("sticky", { id: "a", z: 3 }), make("sticky", { id: "b", z: 9 })];
    expect(make("sticky", { z: nextZ(existing) }).z).toBe(10);
  });
});

describe("clampGeometry", () => {
  it("enforces the per-kind minimum and drops non-finite input", () => {
    expect(clampGeometry("text", { x: 1, y: 2, w: 2, h: 3 })).toEqual({ x: 1, y: 2, w: 12, h: 8 });
    expect(clampGeometry("sticky", { x: Number.NaN, y: 5, w: Number.POSITIVE_INFINITY, h: 90 })).toEqual({
      x: 0,
      y: 5,
      w: 60,
      h: 90,
    });
    for (const kind of Object.keys(MIN_SIZE) as ElementKind[]) {
      const min = MIN_SIZE[kind];
      expect(clampGeometry(kind, { x: 0, y: 0, w: 0, h: 0 })).toMatchObject({ w: min.w, h: min.h });
      expect(DEFAULT_SIZE[kind].w).toBeGreaterThanOrEqual(min.w);
      expect(DEFAULT_SIZE[kind].h).toBeGreaterThanOrEqual(min.h);
    }
  });
});

describe("validatePatch", () => {
  it("accepts well-formed patches", () => {
    expect(validatePatch({ x: 1.5, y: -2, w: 100, h: 100, z: 3 })).toEqual({ ok: true });
    expect(validatePatch({ data: { text: "hi" } })).toEqual({ ok: true });
    expect(validatePatch({})).toEqual({ ok: true });
  });

  it("rejects non-finite geometry", () => {
    for (const patch of [{ x: Number.NaN }, { y: Number.POSITIVE_INFINITY }, { w: "10" }, { h: null }]) {
      const result = validatePatch(patch);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toBe("validation_error");
    }
  });

  it("accepts a valid group id, null to ungroup, and rejects malformed group ids", () => {
    expect(validatePatch({ groupId: "grp-1_A" })).toEqual({ ok: true });
    expect(validatePatch({ groupId: null })).toEqual({ ok: true });
    expect(validatePatch({ groupId: "" }).ok).toBe(false);
    expect(validatePatch({ groupId: "has space" }).ok).toBe(false);
    expect(validatePatch({ groupId: "x".repeat(65) }).ok).toBe(false);
    expect(validatePatch({ groupId: 7 }).ok).toBe(false);
    expect(validatePatch({ groupId: "__proto__" }).ok).toBe(false);
  });

  it("rejects unknown top-level keys and non-integer z", () => {
    expect(validatePatch({ version: 2 }).ok).toBe(false);
    expect(validatePatch({ x: 1, kind: "text" }).ok).toBe(false);
    expect(validatePatch({ z: 1.5 }).ok).toBe(false);
    expect(validatePatch(null).ok).toBe(false);
    expect(validatePatch([{ x: 1 }]).ok).toBe(false);
    expect(validatePatch({ data: "nope" }).ok).toBe(false);
  });

  it("rejects data over 128 KB", () => {
    const big = { text: "x".repeat(128 * 1024) };
    expect(validatePatch({ data: big }).ok).toBe(false);
    const underLimit = { text: "x".repeat(120 * 1024) };
    expect(validatePatch({ data: underLimit })).toEqual({ ok: true });
  });
});

describe("applyPatch", () => {
  it("shallow-merges data and keeps sibling keys", () => {
    const sticky = make("sticky", { data: { text: "before" } });
    const patched = applyPatch(sticky, { data: { text: "after" } });
    expect(patched.data).toEqual({ text: "after", color: "yellow", marks: [] });
    expect(sticky.data).toEqual({ text: "before", color: "yellow", marks: [] });
  });

  it("clamps geometry to the kind minimum and leaves untouched fields alone", () => {
    const sticky = make("sticky");
    const patched = applyPatch(sticky, { x: 100, w: 4, h: 10 });
    expect(patched.x).toBe(100);
    expect(patched.y).toBe(sticky.y);
    expect(patched.w).toBe(60);
    expect(patched.h).toBe(60);
    expect(patched.version).toBe(sticky.version);
    expect(patched.id).toBe(sticky.id);
  });

  it("sets, keeps and clears groupId via applyPatch", () => {
    const sticky = make("sticky");
    expect(sticky.groupId).toBeUndefined();
    const grouped = applyPatch(sticky, { groupId: "g1" });
    expect(grouped.groupId).toBe("g1");
    expect(applyPatch(grouped, { x: 5 }).groupId).toBe("g1");
    const ungrouped = applyPatch(grouped, { groupId: null });
    expect(ungrouped.groupId).toBeUndefined();
    expect("groupId" in ungrouped).toBe(false);
  });

  it("applies a z patch and keeps the previous z when omitted", () => {
    const sticky = make("sticky", { z: 3 });
    expect(applyPatch(sticky, { z: 9 }).z).toBe(9);
    expect(applyPatch(sticky, { x: 10 }).z).toBe(3);
  });
});

describe("sortByZ", () => {
  it("orders by z then id without mutating the input", () => {
    const a = make("sticky", { id: "b", z: 2 });
    const b = make("sticky", { id: "a", z: 2 });
    const c = make("sticky", { id: "c", z: 1 });
    const input = [a, b, c];
    expect(sortByZ(input).map((el) => el.id)).toEqual(["c", "a", "b"]);
    expect(input.map((el) => el.id)).toEqual(["b", "a", "c"]);
  });
});

describe("duplicateElement", () => {
  it("copies with a fresh id at +16/+16 and z+1", () => {
    const original = make("sticky", { id: "orig", x: 100, y: 200, z: 4 });
    const copy = duplicateElement(original, { id: "copy", createdBy: "user-2", now: 99 });
    expect(copy.id).toBe("copy");
    expect(copy.x).toBe(116);
    expect(copy.y).toBe(216);
    expect(copy.z).toBe(5);
    expect(copy.version).toBe(1);
    expect(copy.rev).toBe(0);
    expect(copy.createdBy).toBe("user-2");
    expect(copy.createdAt).toBe(99);
    expect(copy.data).toEqual(original.data);
    expect(copy.data).not.toBe(original.data);
  });

  it("deep-copies widget data so edits do not alias", () => {
    const quiz = make("quiz", { data: { title: "Q", questions: [] } });
    const copy = duplicateElement(quiz, { id: "quiz-2" });
    expect(copy.data).toEqual(quiz.data);
    expect(copy.data).not.toBe(quiz.data);
    if (copy.kind === "quiz") (copy.data.questions as unknown[]).push({ id: "x" });
    if (quiz.kind === "quiz") expect(quiz.data.questions).toHaveLength(0);
  });
});

describe("visibility and position lock helpers", () => {
  it("resolves visibility levels with legacy locked fallback", () => {
    const plain = make("sticky");
    expect(elementVisibility(plain)).toBe("everyone");
    expect(isElementLocked(plain)).toBe(false);
    expect(isElementLockedForAll(plain)).toBe(false);

    const legacy = make("sticky", { data: { text: "", color: "yellow", locked: true } });
    expect(elementVisibility(legacy)).toBe("teacher");
    expect(isElementLocked(legacy)).toBe(true);
    expect(isElementLockedForAll(legacy)).toBe(false);

    const lockedAll = applyPatch(plain, visibilityPatch("locked"));
    expect(elementVisibility(lockedAll)).toBe("locked");
    expect(isElementLocked(lockedAll)).toBe(true);
    expect(isElementLockedForAll(lockedAll)).toBe(true);
    expect((lockedAll.data as Record<string, unknown>)["locked"]).toBe(true);

    const backToOpen = applyPatch(lockedAll, visibilityPatch("everyone"));
    expect(elementVisibility(backToOpen)).toBe("everyone");
    expect(isElementLocked(backToOpen)).toBe(false);
    expect((backToOpen.data as Record<string, unknown>)["locked"]).toBe(false);
  });

  it("tracks pinned state and validates pinned/visibility patch fields", () => {
    const plain = make("shape");
    expect(isElementPinned(plain)).toBe(false);
    const pinned = applyPatch(plain, pinPatch(true));
    expect(isElementPinned(pinned)).toBe(true);

    expect(validatePatch({ data: { pinned: true, visibility: "teacher" } })).toEqual({ ok: true });
    expect(validatePatch({ data: { pinned: "yes" } }).ok).toBe(false);
    expect(validatePatch({ data: { visibility: "admin" } }).ok).toBe(false);
  });
});

describe("defaultTextFontSizeForZoom", () => {
  it("returns 16 at 100% zoom and scales inversely with zoom to keep 16px visual size", () => {
    expect(defaultTextFontSizeForZoom(1)).toBe(16);
    expect(defaultTextFontSizeForZoom(0.5)).toBe(32);
    expect(defaultTextFontSizeForZoom(2)).toBe(8);
    expect(defaultTextFontSizeForZoom(0.25)).toBe(64);
    expect(defaultTextFontSizeForZoom(4)).toBe(4);
    expect(defaultTextFontSizeForZoom(0.1)).toBe(160);
  });

  it("clamps extreme zoom values and falls back to 16 for invalid inputs", () => {
    expect(defaultTextFontSizeForZoom(0.01)).toBe(400);
    expect(defaultTextFontSizeForZoom(100)).toBe(1);
    expect(defaultTextFontSizeForZoom(0)).toBe(16);
    expect(defaultTextFontSizeForZoom(Number.NaN)).toBe(16);
  });
});

describe("shapeHasFill, isContourOnlyElement, and elementIntersectsMarquee", () => {
  it("treats fillEnabled=false and zero-alpha fills as unfilled outlines", () => {
    const filled = make("shape", { data: { shape: "rect", fill: "#ffffff", stroke: "#111827", strokeWidth: 2 } });
    const noFillFlag = applyPatch(filled, { data: { fillEnabled: false } });
    const alphaZero = applyPatch(filled, { data: { fill: "#ffffff00" } });
    const semiAlpha = applyPatch(filled, { data: { fill: "#ffffff80" } });

    expect(shapeHasFill((filled as Extract<Element, { kind: "shape" }>).data)).toBe(true);
    expect(shapeHasFill((noFillFlag as Extract<Element, { kind: "shape" }>).data)).toBe(false);
    expect(shapeHasFill((alphaZero as Extract<Element, { kind: "shape" }>).data)).toBe(false);
    expect(shapeHasFill((semiAlpha as Extract<Element, { kind: "shape" }>).data)).toBe(true);

    expect(isContourOnlyElement(filled)).toBe(false);
    expect(isContourOnlyElement(noFillFlag)).toBe(true);
    expect(isContourOnlyElement(alphaZero)).toBe(true);
    expect(isContourOnlyElement(make("arrow", { data: { points: [0, 0, 10, 10], stroke: "#111827", strokeWidth: 2, arrowhead: "end" } }))).toBe(true);
    expect(isContourOnlyElement(make("freehand", { data: { points: [0, 0, 10, 10], stroke: "#111827", strokeWidth: 2 } }))).toBe(true);
  });

  it("ignores marquee boxes and zero-area clicks strictly inside an unfilled shape", () => {
    for (const shapeKind of ["rect", "ellipse", "triangle", "diamond"] as const) {
      const outer = make("shape", {
        x: 0,
        y: 0,
        w: 400,
        h: 400,
        data: { shape: shapeKind, fill: "#ffffff", fillEnabled: false, stroke: "#111827", strokeWidth: 2 },
      });
      // Click / marquee strictly inside the center does not select the outline shape.
      expect(elementIntersectsMarquee(outer, { x: 180, y: 180, w: 0, h: 0 }, false)).toBe(false);
      expect(elementIntersectsMarquee(outer, { x: 160, y: 160, w: 80, h: 80 }, false)).toBe(false);
      // Enclosing marquee selects it.
      expect(elementIntersectsMarquee(outer, { x: -10, y: -10, w: 420, h: 420 }, false)).toBe(true);
    }

    // Crossing an edge of an unfilled rect selects it, while a filled rect is still selected from inside.
    const hollowRect = make("shape", {
      x: 0,
      y: 0,
      w: 300,
      h: 300,
      data: { shape: "rect", fill: "#ffffff", fillEnabled: false, stroke: "#111827", strokeWidth: 2 },
    });
    expect(elementIntersectsMarquee(hollowRect, { x: -10, y: 100, w: 20, h: 40 }, false)).toBe(true);

    const filledRect = make("shape", {
      x: 0,
      y: 0,
      w: 300,
      h: 300,
      data: { shape: "rect", fill: "#ffffff", fillEnabled: true, stroke: "#111827", strokeWidth: 2 },
    });
    expect(elementIntersectsMarquee(filledRect, { x: 100, y: 100, w: 50, h: 50 }, false)).toBe(true);

    // Locked-for-all cover fills the bounding box for teachers so they can still marquee it from inside.
    const lockedHollow = applyPatch(hollowRect, visibilityPatch("locked"));
    expect(elementIntersectsMarquee(lockedHollow, { x: 100, y: 100, w: 50, h: 50 }, true)).toBe(true);
  });
});

describe("shapeCornerRadiusPx", () => {
  it("scales percentage corner radius proportionally with the rectangle size", () => {
    expect(shapeCornerRadiusPx({ radius: 50, radiusUnit: "percent" }, 200, 100)).toBe(25);
    expect(shapeCornerRadiusPx({ radius: 50, radiusUnit: "percent" }, 400, 200)).toBe(50);
    expect(shapeCornerRadiusPx({ radius: 100, radiusUnit: "percent" }, 120, 80)).toBe(40);
  });

  it("keeps legacy pixel corner radius capped to half the shorter side", () => {
    expect(shapeCornerRadiusPx({ radius: 16 }, 200, 100)).toBe(16);
    expect(shapeCornerRadiusPx({ radius: 80 }, 200, 100)).toBe(50);
    expect(shapeCornerRadiusPx({}, 200, 100)).toBe(0);
  });
});

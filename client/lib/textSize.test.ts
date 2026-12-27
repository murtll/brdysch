import { describe, expect, it } from "vitest";
import type { TextMeasure } from "@shared/textMeasure";
import type { ShapeElement, TextElement } from "@shared/types";
import { scaleTextFromVerticalResize, withAutoTextSize } from "./textSize";

const measure: TextMeasure = (text, style) => text.length * style.fontSize * 0.6;

function text(overrides: Partial<TextElement> = {}): TextElement {
  return {
    id: "t1",
    boardId: "b1",
    kind: "text",
    x: 0,
    y: 0,
    w: 100,
    h: 24,
    z: 1,
    createdBy: "u1",
    version: 1,
    rev: 1,
    deleted: false,
    createdAt: 1,
    updatedAt: 1,
    data: { text: "", fontSize: 20, align: "left", color: "#111827", marks: [] },
    ...overrides,
  };
}

describe("withAutoTextSize", () => {
  it("adds the width a longer line needs to a text patch", () => {
    const patch = withAutoTextSize(text(), { data: { text: "abcdefghijkl" } }, measure);
    // 12 chars × 12px = 144px (+2 pad).
    expect(patch.w).toBe(146);
  });

  it("shrinks the box when the text is deleted", () => {
    const tall = text({
      w: 300,
      h: 120,
      data: { text: "a\nb\nc", fontSize: 20, align: "left", color: "#111827", marks: [] },
    });
    const patch = withAutoTextSize(tall, { data: { text: "a" } }, measure);
    expect(patch.w).toBe(14);
    expect(patch.h).toBe(Math.ceil(20 * 1.35));
  });

  it("sets the height for explicit line breaks without extra slack", () => {
    const patch = withAutoTextSize(text({ w: 300 }), { data: { text: "a\nb\nc" } }, measure);
    expect(patch.w).toBe(14);
    expect(patch.h).toBe(Math.ceil(3 * 20 * 1.35));
  });

  it("pins the width when the user sets one by hand and wraps inside it", () => {
    const auto = text({ w: 100, data: { text: "a".repeat(20), fontSize: 20, align: "left", color: "#111827", marks: [] } });
    const patch = withAutoTextSize(auto, { w: 90 }, measure);
    expect(patch.w).toBe(90);
    expect(patch.data).toEqual({ nowrap: false });
    // Wrapped text inside the pinned width needs more than one line.
    expect(patch.h).toBeGreaterThan(Math.ceil(20 * 1.35));
  });

  it("keeps a pinned width when the text changes", () => {
    const pinned = text({
      w: 100,
      data: { text: "a".repeat(30), fontSize: 20, align: "left", color: "#111827", marks: [], nowrap: false },
    });
    const patch = withAutoTextSize(pinned, { data: { text: "short" } }, measure);
    expect(patch.w).toBeUndefined();
  });

  it("passes geometry-only patches and other kinds through untouched", () => {
    expect(withAutoTextSize(text(), { x: 10 }, measure)).toEqual({ x: 10 });
    const sticky = { ...text(), kind: "sticky" } as unknown as TextElement;
    expect(withAutoTextSize(sticky, { data: { text: "long line" } }, measure)).toEqual({ data: { text: "long line" } });
  });

  it("expands a shape height when wrapped text exceeds its current bounds", () => {
    const shape: ShapeElement = {
      id: "s1",
      boardId: "b1",
      kind: "shape",
      x: 0,
      y: 0,
      w: 120,
      h: 80,
      z: 1,
      createdBy: "u1",
      version: 1,
      rev: 1,
      deleted: false,
      createdAt: 1,
      updatedAt: 1,
      data: { shape: "rect", fill: "#ffffff", stroke: "#111827", strokeWidth: 2 },
    };
    const longText = "word ".repeat(25).trim();
    const patch = withAutoTextSize(shape, { data: { text: longText } }, measure);
    expect(patch.h).toBeGreaterThan(80);
  });

  it("keeps a shape height unchanged when short text fits inside it", () => {
    const shape: ShapeElement = {
      id: "s1",
      boardId: "b1",
      kind: "shape",
      x: 0,
      y: 0,
      w: 160,
      h: 160,
      z: 1,
      createdBy: "u1",
      version: 1,
      rev: 1,
      deleted: false,
      createdAt: 1,
      updatedAt: 1,
      data: { shape: "rect", fill: "#ffffff", stroke: "#111827", strokeWidth: 2 },
    };
    const patch = withAutoTextSize(shape, { data: { text: "Hello" } }, measure);
    expect(patch.h).toBeUndefined();
  });
});

describe("scaleTextFromVerticalResize", () => {
  it("scales fontSize and auto-fits box when dragging the bottom handle vertically", () => {
    const el = text({
      x: 100,
      y: 50,
      w: 62,
      h: 27,
      data: { text: "Hello", fontSize: 20, align: "left", color: "#111827", marks: [] },
    });
    const scaled = scaleTextFromVerticalResize(el, "s", 27, measure);
    expect(scaled.fontSize).toBe(40);
    expect(scaled.x).toBe(100);
    expect(scaled.y).toBe(50);
    expect(scaled.w).toBeGreaterThan(62);
    expect(scaled.h).toBe(Math.ceil(40 * 1.35));
  });

  it("keeps the bottom edge anchored when dragging the top handle", () => {
    const el = text({
      x: 100,
      y: 100,
      w: 62,
      h: 27,
      data: { text: "Hello", fontSize: 20, align: "left", color: "#111827", marks: [] },
    });
    const scaled = scaleTextFromVerticalResize(el, "n", -27, measure);
    expect(scaled.fontSize).toBe(40);
    expect(scaled.y + scaled.h).toBe(100 + 27);
  });

  it("keeps fixed width on nowrap: false text while scaling fontSize and wrapped height", () => {
    const el = text({
      x: 0,
      y: 0,
      w: 100,
      h: 54,
      data: { text: "a".repeat(20), fontSize: 20, align: "left", color: "#111827", marks: [], nowrap: false },
    });
    const scaled = scaleTextFromVerticalResize(el, "s", 27, measure);
    expect(scaled.fontSize).toBe(30);
    expect(scaled.w).toBe(100);
    expect(scaled.h).toBeGreaterThan(54);
  });

  it("clamps scaled fontSize between 1 and 400", () => {
    const el = text({ h: 27, data: { text: "a", fontSize: 20, align: "left", color: "#111827", marks: [] } });
    expect(scaleTextFromVerticalResize(el, "s", -100, measure).fontSize).toBe(1);
    expect(scaleTextFromVerticalResize(el, "s", 2000, measure).fontSize).toBe(400);
  });
});

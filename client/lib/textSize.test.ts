import { describe, expect, it } from "vitest";
import type { TextMeasure } from "@shared/textMeasure";
import type { TextElement } from "@shared/types";
import { withAutoTextSize } from "./textSize";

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
    expect(patch.w).toBe(40);
    expect(patch.h).toBe(Math.ceil(20 * 1.35));
  });

  it("sets the height for explicit line breaks without extra slack", () => {
    const patch = withAutoTextSize(text({ w: 300 }), { data: { text: "a\nb\nc" } }, measure);
    expect(patch.w).toBe(40);
    expect(patch.h).toBe(Math.ceil(3 * 20 * 1.35));
  });

  it("passes geometry-only patches and other kinds through untouched", () => {
    expect(withAutoTextSize(text(), { x: 10 }, measure)).toEqual({ x: 10 });
    const sticky = { ...text(), kind: "sticky" } as unknown as TextElement;
    expect(withAutoTextSize(sticky, { data: { text: "long line" } }, measure)).toEqual({ data: { text: "long line" } });
  });
});

import { describe, expect, it } from "vitest";
import { countWrappedLines, growTextBox, longestLineWidth, type TextMeasure } from "./textMeasure";

// 0.6 × fontSize per character; bold 10% wider.
const measure: TextMeasure = (text, style) => text.length * style.fontSize * (style.bold ? 0.66 : 0.6);

describe("longestLineWidth", () => {
  it("measures the widest explicit line, not the whole text", () => {
    expect(longestLineWidth("abcde\nab", [], 10, measure)).toBeCloseTo(30);
  });
});

describe("growTextBox", () => {
  it("widens the box when a typed line outgrows it", () => {
    const size = growTextBox({ text: "abcdefghij", fontSize: 10, w: 40, h: 24 }, measure, { w: 40, h: 24 });
    // 10 chars × 6px = 60px plus the anti-wrap pad.
    expect(size.w).toBe(62);
    expect(size.h).toBe(24);
  });

  it("grows taller when new lines exceed the box height", () => {
    const size = growTextBox({ text: "a\nb\nc", fontSize: 20, w: 200, h: 24 }, measure, { w: 40, h: 24 });
    expect(size.w).toBe(200);
    expect(size.h).toBe(Math.ceil(3 * 20 * 1.35));
  });

  it("never shrinks a manual resize", () => {
    const size = growTextBox({ text: "hi", fontSize: 10, w: 400, h: 300 }, measure, { w: 40, h: 24 });
    expect(size).toEqual({ w: 400, h: 300 });
  });

  it("grows a fixed-width box only in height", () => {
    const size = growTextBox({ text: "a".repeat(40), fontSize: 10, nowrap: false, w: 100, h: 24 }, measure, {
      w: 40,
      h: 24,
    });
    expect(size.w).toBe(100);
    expect(size.h).toBeGreaterThan(24);
    expect(countWrappedLines("a".repeat(40), [], 100, 10, measure)).toBeGreaterThan(1);
  });
});

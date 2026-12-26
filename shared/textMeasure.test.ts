import { describe, expect, it } from "vitest";
import { countWrappedLines, fitTextBox, longestLineWidth, type TextMeasure } from "./textMeasure";

// 0.6 × fontSize per character; bold 10% wider.
const measure: TextMeasure = (text, style) => text.length * style.fontSize * (style.bold ? 0.66 : 0.6);

describe("longestLineWidth", () => {
  it("measures the widest explicit line, not the whole text", () => {
    expect(longestLineWidth("abcde\nab", [], 10, measure)).toBeCloseTo(30);
  });
});

describe("fitTextBox", () => {
  it("widens an auto-width box when a typed line outgrows it", () => {
    const size = fitTextBox({ text: "abcdefghij", fontSize: 10, w: 40, h: 24 }, measure, { w: 40, h: 24 });
    // 10 chars × 6px = 60px plus the anti-wrap pad.
    expect(size.w).toBe(62);
    expect(size.h).toBe(24);
  });

  it("shrinks an auto-width box back when the text gets shorter", () => {
    const size = fitTextBox({ text: "ab", fontSize: 10, w: 300, h: 200 }, measure, { w: 40, h: 24 });
    expect(size).toEqual({ w: 40, h: 24 });
  });

  it("fits height to the explicit lines for an auto-width box (never wraps)", () => {
    const size = fitTextBox({ text: "a\nb\nc", fontSize: 20, w: 200, h: 24 }, measure, { w: 40, h: 24 });
    expect(size.w).toBe(40);
    expect(size.h).toBe(Math.ceil(3 * 20 * 1.35));
  });

  it("keeps a fixed-width box width, wraps inside it and fits its height", () => {
    const lines = countWrappedLines("a".repeat(40), [], 100, 10, measure);
    expect(lines).toBeGreaterThan(1);
    const size = fitTextBox(
      { text: "a".repeat(40), fontSize: 10, nowrap: false, w: 100, h: 24 },
      measure,
      { w: 40, h: 24 },
    );
    expect(size.w).toBe(100);
    expect(size.h).toBe(Math.ceil(lines * 10 * 1.35));
  });
});

  it("adds list indentation width when lines are formatted as a list", () => {
    const plain = fitTextBox({ text: "abcdefghij", fontSize: 10, w: 40, h: 24 }, measure, { w: 40, h: 24 });
    const listed = fitTextBox(
      { text: "abcdefghij", fontSize: 10, lists: [{ line: 0, type: "bullet" }], w: 40, h: 24 },
      measure,
      { w: 40, h: 24 },
    );
    expect(listed.w).toBeGreaterThan(plain.w);
  });

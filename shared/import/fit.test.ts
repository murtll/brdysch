import { describe, expect, it } from "vitest";
import { countWrappedLines, fitImportedTextElements, rangeWidth, type TextMeasure } from "./fit";
import type { ImportedElement } from "./types";

// Fixed-width stub: 0.6 × fontSize per character, bold 10% wider.
const measure: TextMeasure = (text, style) => text.length * style.fontSize * (style.bold ? 0.66 : 0.6);

function text(overrides: Partial<ImportedElement> = {}, data: Record<string, unknown> = {}): ImportedElement {
  return {
    kind: "text",
    x: 0,
    y: 0,
    w: 120,
    h: 20,
    z: 1,
    data: { text: "hello world", fontSize: 10, align: "left", color: "#111827", marks: [], ...data },
    ...overrides,
  };
}

describe("text measurement helpers", () => {
  it("measures ranges with bold runs wider than regular ones", () => {
    expect(rangeWidth("abcd", [], 0, 4, 10, measure)).toBeCloseTo(24);
    const marked = rangeWidth("abcd", [{ start: 0, end: 2, bold: true }], 0, 4, 10, measure);
    expect(marked).toBeCloseTo(2 * 10 * 0.66 + 2 * 10 * 0.6);
    expect(rangeWidth("abcd", [], 2, 2, 10, measure)).toBe(0);
  });

  it("counts wrapped lines by width and honours explicit newlines", () => {
    expect(countWrappedLines("hello world", [], 200, 10, measure)).toBe(1);
    expect(countWrappedLines("hello world", [], 40, 10, measure)).toBe(2);
    expect(countWrappedLines("a\nb\nc", [], 200, 10, measure)).toBe(3);
  });
});

describe("fitImportedTextElements", () => {
  it("shrinks a single-line text that would overflow its box", () => {
    // "hello world" is 11 × 6 = 66px at fontSize 10; a 33px box halves it.
    const [fitted] = fitImportedTextElements([text({ w: 33 }, { nowrap: true })], measure);
    const fontSize = fitted?.data["fontSize"] as number;
    expect(fontSize).toBeLessThan(10);
    expect(fontSize).toBeGreaterThan(4.9);
    expect(11 * fontSize * 0.6).toBeLessThanOrEqual(33);
    expect(fitted?.x).toBe(0);
    expect(fitted?.w).toBe(33);
  });

  it("shrinks wrapped text to fit the original height instead of growing the box", () => {
    // 10 words of 5 chars at fs 10: each word 30px, box 100px wide → 2 words/line.
    const long = Array.from({ length: 10 }, () => "abcde").join(" ");
    const [fitted] = fitImportedTextElements([text({ w: 100, h: 24 }, { text: long, nowrap: false })], measure);
    expect(fitted?.h).toBe(24);
    expect(fitted?.w).toBe(100);
    expect(fitted?.data["fontSize"]).toBeLessThan(10);
    const lines = countWrappedLines(long, [], 100, fitted?.data["fontSize"] as number, measure);
    expect(lines * (fitted?.data["fontSize"] as number) * 1.35).toBeLessThanOrEqual(24.5);
  });

  it("trims excess vertical and horizontal slack on auto-width text while keeping alignment", () => {
    // "WARM-UP" is 7 × 20 × 0.6 = 84px wide (+2 pad = 86px) and 22px tall (clamped to 24px).
    const [centered] = fitImportedTextElements(
      [text({ x: 100, y: 50, w: 200, h: 60 }, { text: "WARM-UP", fontSize: 20, lineHeight: 1.1, align: "center", nowrap: true })],
      measure,
    );
    expect(centered).toMatchObject({ x: 157, y: 50, w: 86, h: 22 });
    const [right] = fitImportedTextElements(
      [text({ x: 100, y: 50, w: 200, h: 60 }, { text: "WARM-UP", fontSize: 20, lineHeight: 1.1, align: "right", nowrap: true })],
      measure,
    );
    expect(right).toMatchObject({ x: 214, y: 50, w: 86, h: 22 });
  });

  it("trims excess height on wrapped text while keeping its wrap width fixed", () => {
    const [fitted] = fitImportedTextElements(
      [text({ x: 10, y: 20, w: 200, h: 80 }, { text: "WARM-UP", fontSize: 24, lineHeight: 1.1, nowrap: false })],
      measure,
    );
    expect(fitted).toMatchObject({ x: 10, y: 20, w: 200, h: Math.ceil(24 * 1.1) });
  });

  it("leaves text that already fits tightly untouched", () => {
    const element = text({ w: 68, h: 14 }, { nowrap: true });
    const [fitted] = fitImportedTextElements([element], measure);
    expect(fitted).toBe(element);
  });

  it("grows the box only when the minimum font size still cannot fit", () => {
    const long = "abcdefghij".repeat(30);
    const [fitted] = fitImportedTextElements([text({ w: 40, h: 10 }, { text: long, nowrap: false })], measure);
    expect(fitted?.data["fontSize"]).toBe(4);
    expect(fitted?.h).toBeGreaterThan(10);
  });

  it("ignores non-text elements", () => {
    const shape: ImportedElement = { kind: "shape", x: 0, y: 0, w: 10, h: 10, z: 1, data: {} };
    expect(fitImportedTextElements([shape], measure)[0]).toBe(shape);
  });
});

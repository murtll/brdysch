import { describe, expect, it } from "vitest";
import {
  hasWholeTextStyle,
  legacyMarkdownToRich,
  normalizeMarks,
  parseRuns,
  readRichText,
  stripColorMarks,
  toggleWholeTextStyle,
} from "./richtext";

describe("parseRuns", () => {
  it("returns one plain run when there are no marks", () => {
    expect(parseRuns("hello", [])).toEqual([
      { text: "hello", bold: false, italic: false, underline: false, strike: false, color: null },
    ]);
  });

  it("splits text at mark boundaries and combines overlapping marks", () => {
    const runs = parseRuns("hello world", [
      { start: 0, end: 5, bold: true },
      { start: 3, end: 8, italic: true, color: "#dc2626" },
    ]);
    expect(runs).toEqual([
      { text: "hel", bold: true, italic: false, underline: false, strike: false, color: null },
      { text: "lo", bold: true, italic: true, underline: false, strike: false, color: "#dc2626" },
      { text: " wo", bold: false, italic: true, underline: false, strike: false, color: "#dc2626" },
      { text: "rld", bold: false, italic: false, underline: false, strike: false, color: null },
    ]);
  });

  it("merges adjacent runs with the same style", () => {
    const runs = parseRuns("abcdef", [
      { start: 0, end: 3, bold: true },
      { start: 3, end: 6, bold: true },
    ]);
    expect(runs).toEqual([
      { text: "abcdef", bold: true, italic: false, underline: false, strike: false, color: null },
    ]);
  });

  it("clamps ranges to the text and drops empty or invalid marks", () => {
    const marks = normalizeMarks("hello", [
      { start: -10, end: 99, underline: true },
      { start: 3, end: 3, bold: true },
      { start: 1, end: 2, color: "not-a-colour" },
      { start: 1, end: 2, strike: true },
    ]);
    expect(marks).toEqual([
      { start: 0, end: 5, underline: true },
      { start: 1, end: 2, strike: true },
    ]);
  });
});

describe("readRichText", () => {
  it("uses stored marks when present", () => {
    expect(readRichText({ text: "hi", marks: [{ start: 0, end: 2, bold: true }] })).toEqual({
      text: "hi",
      marks: [{ start: 0, end: 2, bold: true }],
    });
  });

  it("converts legacy markdown elements once when marks are absent", () => {
    const rich = readRichText({ text: "a **b** *c* ~~d~~ __e__" });
    expect(rich.text).toBe("a b c d e");
    expect(parseRuns(rich.text, rich.marks).map((run) => run.text)).toEqual(["a ", "b", " ", "c", " ", "d", " ", "e"]);
    expect(rich.marks.every((mark) => mark.start < mark.end)).toBe(true);
  });

  it("keeps legacy unmatched markers as literal text", () => {
    expect(legacyMarkdownToRich("2 * 3 = 6").text).toBe("2 * 3 = 6");
    expect(legacyMarkdownToRich("**open").text).toBe("**open");
  });
});

describe("whole-text formatting helpers", () => {
  it("enables a style across the whole text when partial or absent, and disables when full", () => {
    const partial = { text: "hello world", marks: [{ start: 0, end: 5, bold: true, color: "#dc2626" }] };
    expect(hasWholeTextStyle(partial, "bold")).toBe(false);

    const allBold = toggleWholeTextStyle(partial, "bold");
    expect(hasWholeTextStyle(allBold, "bold")).toBe(true);
    expect(parseRuns(allBold.text, allBold.marks)).toEqual([
      { text: "hello", bold: true, italic: false, underline: false, strike: false, color: "#dc2626" },
      { text: " world", bold: true, italic: false, underline: false, strike: false, color: null },
    ]);

    const noneBold = toggleWholeTextStyle(allBold, "bold");
    expect(hasWholeTextStyle(noneBold, "bold")).toBe(false);
    expect(parseRuns(noneBold.text, noneBold.marks)).toEqual([
      { text: "hello", bold: false, italic: false, underline: false, strike: false, color: "#dc2626" },
      { text: " world", bold: false, italic: false, underline: false, strike: false, color: null },
    ]);
  });

  it("strips per-run colours while preserving other marks", () => {
    const value = {
      text: "hello world",
      marks: [
        { start: 0, end: 5, bold: true, color: "#dc2626" },
        { start: 6, end: 11, color: "#2563eb" },
      ],
    };
    const stripped = stripColorMarks(value);
    expect(stripped).toEqual([{ start: 0, end: 5, bold: true }]);
  });
});

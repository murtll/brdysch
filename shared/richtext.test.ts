import { describe, expect, it } from "vitest";
import {
  clipboardRichText,
  groupRichTextBlocks,
  parseClipboardHtml,
  richTextToInsertHtml,
  hasWholeTextList,
  hasWholeTextStyle,
  legacyMarkdownToRich,
  normalizeLists,
  normalizeMarks,
  parseRuns,
  readRichText,
  rebaseRichText,
  serializeEditable,
  stripColorMarks,
  toggleWholeTextList,
  toggleWholeTextStyle,
  trimRichText,
  wholeTextColor,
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

  it("reports a single shared color or null when runs carry mixed colors", () => {
    expect(
      wholeTextColor(
        { text: "hello", marks: [{ start: 0, end: 5, color: "#7C3AED" }] },
        "#111827",
      ),
    ).toBe("#7c3aed");
    expect(
      wholeTextColor(
        { text: "hello world", marks: [{ start: 0, end: 5, color: "#7c3aed" }] },
        "#111827",
      ),
    ).toBeNull();
    expect(
      wholeTextColor(
        { text: "hello", marks: [{ start: 0, end: 5, bold: true }] },
        "#111827",
      ),
    ).toBe("#111827");
  });
});


describe("serializeEditable", () => {
  const plain = { bold: false, italic: false, underline: false, strike: false, color: null };
  const text = (value: string, style = plain) => ({ type: "text" as const, text: value, style });
  const el = (tag: string, children: unknown[] = []) => ({
    type: "element" as const,
    tag,
    children: children as never[],
  });

  it("keeps browser block line breaks as \\n (Enter produces <div> blocks)", () => {
    const value = serializeEditable([text("first"), el("DIV", [text("second")]), el("DIV", [text("third")])]);
    expect(value.text).toBe("first\nsecond\nthird");
  });

  it("turns <br> into a newline and ignores the trailing caret filler", () => {
    expect(serializeEditable([text("a"), el("BR"), text("b")]).text).toBe("a\nb");
    expect(serializeEditable([text("a"), el("BR")]).text).toBe("a");
  });

  it("keeps an explicit empty line from a block holding only <br>", () => {
    expect(serializeEditable([el("DIV", [text("a")]), el("DIV", [el("BR")]), el("DIV", [text("b")])]).text).toBe(
      "a\n\nb",
    );
  });

  it("does not double empty lines when browsers wrap the caret <br> inside inline elements", () => {
    const italic = { ...plain, italic: true };
    expect(
      serializeEditable([
        el("DIV", [text("Describe", italic)]),
        el("DIV", [el("SPAN", [el("BR")])]),
        el("DIV", [text("Choose", italic)]),
      ]).text,
    ).toBe("Describe\n\nChoose");

    expect(
      serializeEditable([
        el("DIV", [el("I", [el("B", [el("BR")])])]),
      ]).text,
    ).toBe("");

    expect(
      serializeEditable([
        el("DIV", [el("SPAN", [text("hello", italic), el("BR")])]),
        el("DIV", [text("world", italic)]),
      ]).text,
    ).toBe("hello\nworld");

    expect(
      serializeEditable([
        el("DIV", [el("SPAN", [el("BR")]), el("SPAN", [el("BR")])]),
      ]).text,
    ).toBe("\n");
  });

  it("keeps inline styles as marks across blocks", () => {
    const bold = { ...plain, bold: true };
    const value = serializeEditable([text("plain "), text("bold", bold), el("DIV", [text("next", bold)])]);
    expect(value.text).toBe("plain bold\nnext");
    expect(value.marks).toEqual([
      { start: 6, end: 10, bold: true },
      { start: 11, end: 15, bold: true },
    ]);
  });

  it("returns an empty value for an empty editor", () => {
    expect(serializeEditable([])).toEqual({ text: "", marks: [] });
    expect(serializeEditable([el("DIV", [el("BR")])]).text).toBe("");
  });
});

describe("lists in rich text", () => {
  const plain = { bold: false, italic: false, underline: false, strike: false, color: null };
  const text = (value: string, style = plain) => ({ type: "text" as const, text: value, style });
  const el = (tag: string, children: unknown[] = []) => ({
    type: "element" as const,
    tag,
    children: children as never[],
  });

  it("serializes UL and OL list items with their line indices", () => {
    const value = serializeEditable([
      el("DIV", [text("Heading")]),
      el("UL", [el("LI", [text("First")]), el("LI", [text("Second")])]),
      el("OL", [el("LI", [text("One")]), el("LI", [el("BR")])]),
    ]);
    expect(value.text).toBe("Heading\nFirst\nSecond\nOne\n");
    expect(value.lists).toEqual([
      { line: 1, type: "bullet" },
      { line: 2, type: "bullet" },
      { line: 3, type: "ordered" },
      { line: 4, type: "ordered" },
    ]);
  });

  it("clamps and deduplicates list entries via normalizeLists", () => {
    expect(
      normalizeLists("a\nb", [
        { line: -1, type: "bullet" },
        { line: 0, type: "bullet" },
        { line: 0, type: "ordered" },
        { line: 5, type: "bullet" },
      ]),
    ).toEqual([{ line: 0, type: "ordered" }]);
  });

  it("toggles whole-text bullet and ordered lists and groups blocks", () => {
    const base = { text: "one\ntwo", marks: [] };
    expect(hasWholeTextList(base, "bullet")).toBe(false);

    const bulleted = toggleWholeTextList(base, "bullet");
    expect(hasWholeTextList(bulleted, "bullet")).toBe(true);
    expect(groupRichTextBlocks(bulleted).map((b) => b.kind)).toEqual(["bullet"]);

    const ordered = toggleWholeTextList(bulleted, "ordered");
    expect(hasWholeTextList(ordered, "ordered")).toBe(true);
    expect(groupRichTextBlocks(ordered).map((b) => b.kind)).toEqual(["ordered"]);

    const cleared = toggleWholeTextList(ordered, "ordered");
    expect(cleared.lists).toBeUndefined();
    expect(readRichText({ text: "one\ntwo", marks: [], lists: cleared.lists }).lists).toBeUndefined();
  });
});

describe("rebaseRichText", () => {
  it("shifts partial marks when typing at the beginning of the text", () => {
    const base = { text: "hello world", marks: [{ start: 6, end: 11, bold: true }] };
    const next = rebaseRichText(base, "Say hello world");
    expect(next).toEqual({
      text: "Say hello world",
      marks: [{ start: 10, end: 15, bold: true }],
    });
  });

  it("shifts a leading partial mark when prepending before it", () => {
    const base = { text: "hello world", marks: [{ start: 0, end: 5, italic: true }] };
    const next = rebaseRichText(base, "Oh hello world");
    expect(next).toEqual({
      text: "Oh hello world",
      marks: [{ start: 3, end: 8, italic: true }],
    });
  });

  it("keeps whole-text styles covering the whole text when prepending or appending", () => {
    const base = {
      text: "hello",
      marks: [{ start: 0, end: 5, bold: true, underline: true }],
    };
    expect(rebaseRichText(base, "Say hello")).toEqual({
      text: "Say hello",
      marks: [{ start: 0, end: 9, bold: true, underline: true }],
    });
    expect(rebaseRichText(base, "hello world")).toEqual({
      text: "hello world",
      marks: [{ start: 0, end: 11, bold: true, underline: true }],
    });
  });

  it("shrinks, trims or drops partial marks on deletions", () => {
    const base = { text: "hello world", marks: [{ start: 6, end: 11, strike: true }] };
    expect(rebaseRichText(base, "hi world")).toEqual({
      text: "hi world",
      marks: [{ start: 3, end: 8, strike: true }],
    });
    expect(rebaseRichText(base, "hi rld")).toEqual({
      text: "hi rld",
      marks: [{ start: 3, end: 6, strike: true }],
    });
    expect(rebaseRichText(base, "hi")).toEqual({
      text: "hi",
      marks: [],
    });
  });

  it("shifts list line numbers when inserting a line before a list item", () => {
    const base = {
      text: "item one\nitem two",
      marks: [],
      lists: [{ line: 0, type: "bullet" as const }],
    };
    const next = rebaseRichText(base, "Heading\nitem one\nitem two");
    expect(next.lists).toEqual([{ line: 1, type: "bullet" }]);
  });
});

describe("clipboard HTML parsing and clean insert HTML", () => {
  it("keeps bold/italic/underline/strike and lists while stripping font-size, font-family and external colors", () => {
    const html = [
      "<meta charset=\"utf-8\">",
      "<style>p { font-family: Georgia; }</style>",
      "<b style=\"font-weight:normal;\">",
      "<p style=\"font-size:24pt;font-family:Arial;color:#333333;\">",
      "<span style=\"font-weight:700;font-style:italic;\">Hello</span> ",
      "<span style=\"text-decoration:underline line-through;color:rgb(255,0,0);\">world</span>",
      "</p>",
      "<ul>\n  <li>First&nbsp;item</li>\n  <li>Second</li>\n</ul>",
      "</b>",
    ].join("");
    const parsed = parseClipboardHtml(html);
    expect(parsed).toEqual({
      text: "Hello world\nFirst item\nSecond",
      marks: [
        { start: 0, end: 5, bold: true, italic: true },
        { start: 6, end: 11, underline: true, strike: true },
      ],
      lists: [
        { line: 1, type: "bullet" },
        { line: 2, type: "bullet" },
      ],
    });
  });

  it("preserves per-run color only for editor data-run spans and ignores StartFragment noise", () => {
    const html =
      "<html><body><!--StartFragment--><span data-run style=\"font-weight:700;color:rgb(220, 38, 38)\">Alert</span><!--EndFragment--></body></html>";
    expect(parseClipboardHtml(html)).toEqual({
      text: "Alert",
      marks: [{ start: 0, end: 5, bold: true, color: "#dc2626" }],
    });
  });

  it("handles preformatted newlines and falls back to plain text when HTML has no text", () => {
    expect(parseClipboardHtml("<pre>a\n  b</pre>")).toEqual({
      text: "a\n  b",
      marks: [],
    });
    expect(clipboardRichText("<img src=\"x.png\">", "hello\r\nworld")).toEqual({
      text: "hello\nworld",
      marks: [],
    });
  });

  it("serializes rich text to clean insert HTML without font-size or font-family", () => {
    const html = richTextToInsertHtml({
      text: "Bold line\nItem 1",
      marks: [{ start: 0, end: 4, bold: true }],
      lists: [{ line: 1, type: "ordered" }],
    });
    expect(html).not.toContain("font-size");
    expect(html).not.toContain("font-family");
    expect(html).toContain("<span data-run style=\"font-weight:700\">Bold</span>");
    expect(html).toContain("<ol><li>Item 1</li></ol>");
  });
});

describe("trimRichText and trimmed clipboardRichText", () => {
  it("trims leading and trailing whitespace while shifting marks and list line indices", () => {
    const trimmed = trimRichText({
      text: "  \n  hello world  \n ",
      marks: [
        { start: 0, end: 2, bold: true },
        { start: 5, end: 10, italic: true, color: "#dc2626" },
        { start: 11, end: 18, underline: true },
      ],
      lists: [{ line: 1, type: "bullet" }],
    });
    expect(trimmed).toEqual({
      text: "hello world",
      marks: [
        { start: 0, end: 5, italic: true, color: "#dc2626" },
        { start: 6, end: 11, underline: true },
      ],
      lists: [{ line: 0, type: "bullet" }],
    });
  });

  it("trims clipboard HTML and plain text on paste", () => {
    expect(clipboardRichText("", "  hello world\r\n  ")).toEqual({
      text: "hello world",
      marks: [],
    });
    expect(clipboardRichText("<p>  <b>Bold</b> text  </p>", "  Bold text  ")).toEqual({
      text: "Bold text",
      marks: [{ start: 0, end: 4, bold: true }],
    });
  });
});

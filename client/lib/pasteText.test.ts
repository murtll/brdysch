import type { TextMeasure } from "@shared/textMeasure";
import { describe, expect, it } from "vitest";
import { preparePastedTextElement } from "./pasteText";

const measure: TextMeasure = (text, style) => text.length * style.fontSize * 0.6;

describe("preparePastedTextElement", () => {
  it("ignores empty or whitespace-only clipboard content", () => {
    expect(
      preparePastedTextElement({
        html: "",
        plainText: "   \n\t ",
        world: { x: 100, y: 200 },
        viewportWidthPx: 1200,
        zoom: 1,
        measure,
      }),
    ).toBeNull();
  });

  it("uses default zoom-scaled fontSize, preserves bold/italic, omits foreign font, and caps width to 30% of screen", () => {
    const longSentence = "word ".repeat(30).trim();
    const prepared = preparePastedTextElement({
      html: `<p style="font-size:48px;font-family:Georgia"><strong>${longSentence}</strong></p>`,
      plainText: longSentence,
      world: { x: 500, y: 400 },
      viewportWidthPx: 1000,
      zoom: 1,
      measure,
    });

    expect(prepared).not.toBeNull();
    expect(prepared!.size.w).toBe(300);
    expect(prepared!.size.h).toBeGreaterThan(Math.ceil(16 * 1.35));
    expect(prepared!.origin).toEqual({
      x: 500 - prepared!.size.w / 2,
      y: 400 - prepared!.size.h / 2,
    });
    expect(prepared!.data).toMatchObject({
      text: longSentence,
      fontSize: 16,
      marks: [{ start: 0, end: longSentence.length, bold: true }],
      nowrap: false,
    });
    expect(prepared!.data["fontFamily"]).toBeUndefined();
  });

  it("keeps short pasted text auto-width and scales fontSize and maxWidth with zoom", () => {
    const prepared = preparePastedTextElement({
      html: "",
      plainText: "Hello",
      world: { x: 200, y: 100 },
      viewportWidthPx: 1000,
      zoom: 0.5,
      measure,
    });

    expect(prepared).not.toBeNull();
    // At zoom 0.5, default fontSize is 32 and 30% screen width is 600 world px; "Hello" fits easily.
    expect(prepared!.data).toEqual({
      text: "Hello",
      fontSize: 32,
      marks: [],
    });
    expect(prepared!.size.w).toBeLessThan(600);
    expect(prepared!.data["nowrap"]).toBeUndefined();
  });

  it("trims leading and trailing whitespace and newlines on pasted text", () => {
    const prepared = preparePastedTextElement({
      html: "<p>  <b>Trimmed</b> line  </p>",
      plainText: "  Trimmed line  \n",
      world: { x: 100, y: 100 },
      viewportWidthPx: 1200,
      zoom: 1,
      measure,
    });

    expect(prepared).not.toBeNull();
    expect(prepared!.data).toEqual({
      text: "Trimmed line",
      fontSize: 16,
      marks: [{ start: 0, end: 7, bold: true }],
    });
  });
});

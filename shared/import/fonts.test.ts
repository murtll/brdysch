import { describe, expect, it } from "vitest";
import { applyImportFontChoices, unmatchedImportFonts } from "./fonts";
import { parseUnidrawJson } from "./unidraw";
import type { ImportedBoard } from "./types";

function unidrawDoc(fonts: string[]): string {
  const elements = fonts.map((tff, index) => ({
    id: `e${index}`,
    type: index % 2 === 0 ? "text" : "sticker",
    schema: 2,
    position: { x: index * 40, y: 0 },
    size: { width: 200, height: 40 },
    zIndex: index,
    alpha: 100,
    isDeleted: false,
    isDTO: true,
    text: `<p>Item ${index}</p>`,
    style: { tfs: 12, tc: "#3A3A3A", ta: "s", tff },
  }));
  return JSON.stringify({ type: "unidraw", version: 1, elements, files: {} });
}

describe("import font mapping", () => {
  it("imports bundled font names directly as presets", () => {
    const board = parseUnidrawJson(
      unidrawDoc([
        "Inter, Segoe UI Emoji",
        "EB Garamond, Segoe UI Emoji",
        "IBM Plex Mono, Segoe UI Emoji",
        "Oswald, Segoe UI Emoji",
        "Caveat, Segoe UI Emoji",
        "Dela Gothic One, Segoe UI Emoji",
      ]),
    );
    expect(board.elements.map((element) => element.data["fontFamily"] ?? "sans")).toEqual([
      "sans",
      "serif",
      "mono",
      "condensed",
      "handwriting",
      "display",
    ]);
    for (const element of board.elements) expect(element.data["fontName"]).toBeUndefined();
  });

  it("keeps unknown font names in `fontName` for the chooser instead of guessing silently", () => {
    const board = parseUnidrawJson(
      unidrawDoc([
        "Neue Haas Unica, Segoe UI Emoji",
        "Neue Haas Unica, Segoe UI Emoji",
        "EB Garamond, Segoe UI Emoji",
        "Roboto, Segoe UI Emoji",
      ]),
    );
    const unmatched = unmatchedImportFonts(board);
    expect(unmatched).toEqual([
      { name: "neue haas unica", count: 2 },
      { name: "roboto", count: 1 },
    ]);
    const unknown = board.elements.find((element) => element.data["fontName"] === "neue haas unica");
    expect(unknown?.data["fontFamily"]).toBeUndefined();
    const known = board.elements.find((element) => element.data["text"] === "Item 2");
    expect(known?.data["fontFamily"]).toBe("serif");
    expect(known?.data["fontName"]).toBeUndefined();
  });

  it("applies the user's choices and drops the temporary name", () => {
    const board = parseUnidrawJson(
      unidrawDoc(["Neue Haas Unica, Segoe UI Emoji", "Roboto, Segoe UI Emoji", "EB Garamond, Segoe UI Emoji"]),
    );
    const applied = applyImportFontChoices(board, { "neue haas unica": "serif", roboto: "sans" });
    expect(unmatchedImportFonts(applied)).toEqual([]);
    expect(applied.elements.map((element) => element.data["fontFamily"] ?? "sans")).toEqual([
      "serif",
      "sans",
      "serif",
    ]);
    // Without a choice an unmatched font falls back to the default instead of leaking into board data.
    const fallback = applyImportFontChoices(board, {});
    expect(fallback.elements[0]?.data["fontFamily"]).toBeUndefined();
    expect(fallback.elements[0]?.data["fontName"]).toBeUndefined();
  });

  it("leaves boards with no unmatched fonts untouched", () => {
    const board: ImportedBoard = {
      format: "unidraw",
      elements: [{ kind: "text", x: 0, y: 0, w: 100, h: 20, z: 1, data: { text: "a", fontFamily: "mono" } }],
      assets: [],
      summary: {},
      notes: [],
    };
    expect(unmatchedImportFonts(board)).toEqual([]);
    expect(applyImportFontChoices(board, {})).toBe(board);
  });
});

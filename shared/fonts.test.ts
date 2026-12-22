import { describe, expect, it } from "vitest";
import {
  DEFAULT_FONT_FAMILY,
  FONT_FAMILIES,
  fontFamilyFromMiro,
  fontFamilyFromName,
  fontFamilyFromUniDraw,
  fontFamilyStack,
  isFontFamilyId,
} from "./fonts";

describe("font families", () => {
  it("offers a fixed set of presets with unique ids and non-empty stacks", () => {
    const ids = FONT_FAMILIES.map((family) => family.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain(DEFAULT_FONT_FAMILY);
    for (const family of FONT_FAMILIES) {
      expect(family.label.length).toBeGreaterThan(0);
      expect(family.stack.length).toBeGreaterThan(0);
      expect(isFontFamilyId(family.id)).toBe(true);
    }
    expect(isFontFamilyId("comic")).toBe(false);
    expect(isFontFamilyId(undefined)).toBe(false);
  });

  it("falls back to the default stack for an absent or unknown family", () => {
    expect(fontFamilyStack(undefined)).toBe(fontFamilyStack("sans"));
    expect(fontFamilyStack("nope" as never)).toBe(fontFamilyStack("sans"));
  });

  it("maps UniDraw serialized font names to the closest preset", () => {
    expect(fontFamilyFromUniDraw("Neue Haas Unica, Segoe UI Emoji")).toBe("sans");
    expect(fontFamilyFromUniDraw("T-Bank Sans, Segoe UI Emoji")).toBe("sans");
    expect(fontFamilyFromUniDraw("EB Garamond, Segoe UI Emoji")).toBe("serif");
    expect(fontFamilyFromUniDraw("Fira Mono, Segoe UI Emoji")).toBe("mono");
    expect(fontFamilyFromUniDraw("IBM Plex Mono, Segoe UI Emoji")).toBe("mono");
    expect(fontFamilyFromUniDraw("Roboto, Segoe UI Emoji")).toBe("sans");
    expect(fontFamilyFromUniDraw("Oswald, Segoe UI Emoji")).toBe("condensed");
    expect(fontFamilyFromUniDraw("Caveat, Segoe UI Emoji")).toBe("handwriting");
    expect(fontFamilyFromUniDraw("Great Vibes, Segoe UI Emoji")).toBe("handwriting");
    expect(fontFamilyFromUniDraw("Dela Gothic One, Segoe UI Emoji")).toBe("display");
    expect(fontFamilyFromUniDraw(123)).toBe("sans");
    expect(fontFamilyFromUniDraw(undefined)).toBe("sans");
  });

  it("maps Miro ffn names and generic CSS families", () => {
    expect(fontFamilyFromMiro("Noto Sans")).toBe("sans");
    expect(fontFamilyFromMiro("Georgia")).toBe("serif");
    expect(fontFamilyFromMiro("Courier New")).toBe("mono");
    expect(fontFamilyFromMiro(undefined)).toBe("sans");
    expect(fontFamilyFromName("serif")).toBe("serif");
    expect(fontFamilyFromName("")).toBe("sans");
  });
});

import { describe, expect, it } from "vitest";
import {
  DEFAULT_FONT_FAMILY,
  FONT_FAMILIES,
  fontFamilyFromMiro,
  fontFamilyFromUniDraw,
  fontFamilyPreset,
  fontFamilyStack,
  isFontFamilyId,
  matchFontFamily,
  primaryFamilyName,
  suggestFontFamily,
} from "./fonts";

describe("font families", () => {
  it("offers a fixed set of bundled presets with unique ids and stacks", () => {
    const ids = FONT_FAMILIES.map((family) => family.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain(DEFAULT_FONT_FAMILY);
    for (const family of FONT_FAMILIES) {
      expect(family.label.length).toBeGreaterThan(0);
      expect(family.family.length).toBeGreaterThan(0);
      // Every stack starts with its bundled family so the @font-face wins over system fallbacks.
      expect(family.stack.toLowerCase()).toContain(family.family);
      expect(isFontFamilyId(family.id)).toBe(true);
    }
    expect(isFontFamilyId("comic")).toBe(false);
    expect(isFontFamilyId(undefined)).toBe(false);
  });

  it("falls back to the default preset for an absent or unknown family", () => {
    expect(fontFamilyStack(undefined)).toBe(fontFamilyStack("sans"));
    expect(fontFamilyStack("nope" as never)).toBe(fontFamilyStack("sans"));
    expect(fontFamilyPreset(undefined).id).toBe(DEFAULT_FONT_FAMILY);
  });

  it("matches bundled families exactly and reports unknown ones as null", () => {
    expect(matchFontFamily("Inter")).toBe("sans");
    expect(matchFontFamily("EB Garamond")).toBe("serif");
    expect(matchFontFamily("IBM Plex Mono")).toBe("mono");
    expect(matchFontFamily("Oswald")).toBe("condensed");
    expect(matchFontFamily("Caveat")).toBe("handwriting");
    expect(matchFontFamily("Dela Gothic One")).toBe("display");
    expect(matchFontFamily('"EB Garamond", Georgia, serif')).toBe("serif");
    expect(matchFontFamily("serif")).toBe("serif");
    expect(matchFontFamily("Neue Haas Unica")).toBeNull();
    expect(matchFontFamily("Roboto")).toBeNull();
    expect(matchFontFamily("")).toBeNull();
    expect(matchFontFamily(undefined)).toBeNull();
  });

  it("suggests the closest preset for names that are not bundled", () => {
    expect(suggestFontFamily("Neue Haas Unica")).toBe("sans");
    expect(suggestFontFamily("Roboto")).toBe("sans");
    expect(suggestFontFamily("Noto Sans")).toBe("sans");
    expect(suggestFontFamily("Times New Roman")).toBe("serif");
    expect(suggestFontFamily("Courier New")).toBe("mono");
    expect(suggestFontFamily("Arial Narrow")).toBe("condensed");
    expect(suggestFontFamily("Comic Sans MS")).toBe("handwriting");
    expect(suggestFontFamily("Impact")).toBe("display");
    expect(suggestFontFamily(undefined)).toBe("sans");
  });

  it("extracts the primary family from UniDraw tff and Miro ffn values", () => {
    expect(primaryFamilyName('"Neue Haas Unica", Segoe UI Emoji')).toBe("neue haas unica");
    expect(fontFamilyFromUniDraw("Neue Haas Unica, Segoe UI Emoji")).toBe("neue haas unica");
    expect(fontFamilyFromUniDraw("EB Garamond, Segoe UI Emoji")).toBe("eb garamond");
    expect(fontFamilyFromUniDraw(123)).toBe("");
    expect(fontFamilyFromUniDraw(undefined)).toBe("");
    expect(fontFamilyFromMiro("EB Garamond")).toBe("eb garamond");
    expect(fontFamilyFromMiro(undefined)).toBe("");
  });
});

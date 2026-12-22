import { describe, expect, it } from "vitest";
import { normalizeBoardBackground, opaqueColor, patternInk, patternStyle } from "./background";

describe("normalizeBoardBackground", () => {
  it("defaults to no pattern and no custom colour", () => {
    expect(normalizeBoardBackground(undefined)).toEqual({ pattern: "none" });
    expect(normalizeBoardBackground(null)).toEqual({ pattern: "none" });
  });

  it("keeps a valid pattern and strips alpha from the colour", () => {
    expect(normalizeBoardBackground({ pattern: "grid", color: "#aabbccdd" })).toEqual({ pattern: "grid", color: "#aabbcc" });
  });

  it("drops an invalid colour and falls back to no pattern for unknown patterns", () => {
    expect(normalizeBoardBackground({ pattern: "dots", color: "red" })).toEqual({ pattern: "dots" });
    expect(normalizeBoardBackground({ pattern: "stars" })).toEqual({ pattern: "none" });
  });

  it("only accepts opaque hex colours", () => {
    expect(opaqueColor("#fff")).toBe("#ffffff");
    expect(opaqueColor("#123456")).toBe("#123456");
    expect(opaqueColor("#12345678")).toBe("#123456");
    expect(opaqueColor("rgb(0,0,0)")).toBeNull();
  });
});

describe("patternStyle", () => {
  it("returns null for the none pattern", () => {
    expect(patternStyle({ pattern: "none" }, "light", { tx: 0, ty: 0, k: 1 })).toBeNull();
  });

  it("scales the cell with zoom and anchors it to the world origin", () => {
    const style = patternStyle({ pattern: "grid" }, "light", { tx: 12, ty: -8, k: 2 });
    expect(style).not.toBeNull();
    expect(style?.backgroundSize).toBe("48px 48px");
    expect(style?.backgroundPosition).toBe("12px -8px");
    expect(style?.backgroundImage).toMatch(/^url\("data:image\/svg\+xml,/);
  });

  it("gives every pattern its own image", () => {
    const at = (pattern: "dots" | "grid" | "lines") =>
      patternStyle({ pattern }, "light", { tx: 0, ty: 0, k: 1 })?.backgroundImage;
    expect(new Set([at("dots"), at("grid"), at("lines")]).size).toBe(3);
  });

  it("uses light marks on a dark canvas and dark marks on a light one", () => {
    expect(patternInk({ pattern: "dots", color: "#101418" }, "light")).toContain("255, 255, 255");
    expect(patternInk({ pattern: "dots", color: "#ffffff" }, "dark")).toContain("15, 23, 42");
    expect(patternInk({ pattern: "dots" }, "dark")).toContain("255, 255, 255");
  });
});

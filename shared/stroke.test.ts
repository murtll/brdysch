import { describe, expect, it } from "vitest";
import { isStrokeDash, strokeDashArray, strokeLineCap, strokePaintStyle } from "./stroke";

describe("stroke dash patterns", () => {
  it("recognises only the three supported dash types", () => {
    for (const value of ["solid", "dashed", "dotted"]) expect(isStrokeDash(value)).toBe(true);
    for (const value of ["", "dash", 1, null, undefined]) expect(isStrokeDash(value)).toBe(false);
  });

  it("leaves the attribute off for solid or an absent type", () => {
    expect(strokeDashArray(undefined, 2)).toBeUndefined();
    expect(strokeDashArray("solid", 2)).toBeUndefined();
  });

  it("scales the dash pattern with the stroke width", () => {
    expect(strokeDashArray("dashed", 2)).toBe("6 4");
    expect(strokeDashArray("dashed", 4)).toBe("12 8");
    expect(strokeDashArray("dotted", 3)).toBe("0 6");
  });

  it("gives dotted strokes round caps and leaves solid/dashed with butt caps", () => {
    expect(strokeLineCap("dotted")).toBe("round");
    expect(strokeLineCap("dashed")).toBe("butt");
    expect(strokeLineCap("solid")).toBe("butt");
    expect(strokePaintStyle("dotted", 2)).toEqual({ strokeDasharray: "0 4", strokeLinecap: "round" });
    expect(strokePaintStyle("solid", 2)).toEqual({ strokeLinecap: "butt" });
  });
});

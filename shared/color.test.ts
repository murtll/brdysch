import { describe, expect, it } from "vitest";
import { colorAlpha, cssColor, isColor, normalizeColor, withAlpha } from "./color";

describe("colour with alpha", () => {
  it("accepts 3, 4, 6 and 8 digit hex colours and rejects other strings", () => {
    for (const value of ["#fff", "#ffff", "#ffffff", "#ffffff80"]) expect(isColor(value)).toBe(true);
    for (const value of ["", "#ff", "#fffff", "red", "rgb(0,0,0)", "#zzzzzz"]) expect(isColor(value)).toBe(false);
  });

  it("normalises short forms and drops the alpha channel when fully opaque", () => {
    expect(normalizeColor("#ABC")).toBe("#aabbcc");
    expect(normalizeColor("#abcd")).toBe("#aabbccdd");
    expect(normalizeColor("#AABBCCFF")).toBe("#aabbcc");
    expect(normalizeColor("#aabbcc80")).toBe("#aabbcc80");
    expect(normalizeColor("nope")).toBe("");
  });

  it("reads and sets the alpha channel", () => {
    expect(colorAlpha("#112233")).toBe(1);
    expect(colorAlpha("#11223380")).toBeCloseTo(128 / 255, 6);
    expect(withAlpha("#112233", 0.5)).toBe("#11223380");
    expect(withAlpha("#11223380", 1)).toBe("#112233");
    expect(withAlpha("#abc", 0)).toBe("#aabbcc00");
  });

  it("clamps out-of-range alpha", () => {
    expect(withAlpha("#112233", 2)).toBe("#112233");
    expect(withAlpha("#112233", -1)).toBe("#11223300");
    expect(withAlpha("#112233", Number.NaN)).toBe("#112233");
  });

  it("returns a transparent fallback for invalid colours", () => {
    expect(cssColor("#11223380")).toBe("#11223380");
    expect(cssColor("not-a-colour")).toBe("transparent");
  });
});

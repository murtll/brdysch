import { describe, expect, it } from "vitest";
import { arrowGeometry } from "./arrowGeometry";

describe("arrowGeometry", () => {
  it("uses the bounding box of the drag and keeps the endpoints relative to it", () => {
    expect(arrowGeometry({ x: 10, y: 20 }, { x: 40, y: 50 })).toEqual({
      x: 10,
      y: 20,
      w: 30,
      h: 30,
      points: [0, 0, 30, 30],
    });
  });

  it("handles drags to the left and upwards (negative direction)", () => {
    const g = arrowGeometry({ x: 100, y: 80 }, { x: 60, y: 20 });
    expect(g).toEqual({ x: 60, y: 20, w: 40, h: 60, points: [40, 60, 0, 0] });
  });

  it("keeps a zero-length drag as a degenerate box with both points at the origin", () => {
    const g = arrowGeometry({ x: 5, y: 5 }, { x: 5, y: 5 });
    expect(g).toEqual({ x: 5, y: 5, w: 0, h: 0, points: [0, 0, 0, 0] });
  });
});

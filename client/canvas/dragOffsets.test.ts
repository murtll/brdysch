import { describe, expect, it } from "vitest";
import { dragOffsets } from "./dragOffsets";

describe("dragOffsets", () => {
  const origin = [
    { id: "a", x: 0, y: 0 },
    { id: "b", x: 100, y: 50 },
  ];

  it("moves every dragged element by the same delta and snaps to the grid", () => {
    // The shared delta (10.5, 9) snaps to (8, 8): both elements move by exactly that.
    const offsets = dragOffsets(origin, { x: 0, y: 0 }, { x: 10.5, y: 9 }, false);
    expect(offsets.map((o) => [o.id, o.x, o.y])).toEqual([
      ["a", 8, 8],
      ["b", 108, 58],
    ]);
  });

  it("keeps the layout: every element moves by identical dx/dy", () => {
    const offsets = dragOffsets(origin, { x: 0, y: 0 }, { x: 24, y: -16 }, false);
    expect(offsets[0]?.dx).toBe(24);
    expect(offsets[1]?.dx).toBe(24);
    expect(offsets[0]?.dy).toBe(-16);
    expect(offsets[1]?.dy).toBe(-16);
  });

  it("uses raw pixels without snapping when Alt (noSnap) is held", () => {
    const offsets = dragOffsets(origin, { x: 0, y: 0 }, { x: 10.5, y: 9 }, true);
    expect(offsets.map((o) => [o.x, o.y])).toEqual([
      [10.5, 9],
      [110.5, 59],
    ]);
  });

  it("accumulates the delta from the gesture start, not from the previous move", () => {
    const first = dragOffsets(origin, { x: 5, y: 5 }, { x: 15, y: 5 }, true);
    const second = dragOffsets(origin, { x: 5, y: 5 }, { x: 25, y: 5 }, true);
    expect(first[0]?.x).toBe(10);
    expect(second[0]?.x).toBe(20);
  });
});

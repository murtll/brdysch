import { describe, expect, it } from "vitest";
import { guideThreshold, selectionBox, snapToGuides, type GuideRect } from "./guides";

const target = (id: string, x: number, y: number, w = 100, h = 100): GuideRect => ({ id, x, y, w, h });

describe("snapToGuides", () => {
  it("snaps the left edge of the selection to a target's left edge", () => {
    const box = { x: 3, y: 400, w: 100, h: 100 };
    const snap = snapToGuides({ box, targets: [target("a", 0, 0)], threshold: 6 });
    expect(snap.dx).toBe(-3);
    expect(snap.lines).toContainEqual({ axis: "x", position: 0, from: 0, to: 500 });
  });

  it("snaps centres together, not only edges", () => {
    const box = { x: 48, y: 210, w: 100, h: 100 }; // centre x = 98, target centre = 100
    const snap = snapToGuides({ box, targets: [target("a", 0, 0, 200, 100)], threshold: 6 });
    expect(snap.dx).toBe(2);
    expect(snap.lines.some((line) => line.axis === "x" && line.position === 100)).toBe(true);
  });

  it("ignores targets further away than the threshold", () => {
    const box = { x: 40, y: 400, w: 100, h: 100 };
    const snap = snapToGuides({ box, targets: [target("a", 0, 0)], threshold: 6 });
    expect(snap.dx).toBe(0);
  });

  it("centres a selection between two neighbours so both gaps are equal", () => {
    // Left neighbour ends at 100, right neighbour starts at 400: a 100-wide box centres at x = 200.
    const targets = [target("left", 0, 0), target("right", 400, 0)];
    const snap = snapToGuides({ box: { x: 194, y: 10, w: 100, h: 100 }, targets, threshold: 6 });
    expect(snap.dx).toBe(6);
    expect(snap.spacings).toEqual([
      { axis: "x", from: 100, to: 200, at: 60 },
      { axis: "x", from: 300, to: 400, at: 60 },
    ]);
  });

  it("repeats an existing gap to place a third element at the same distance", () => {
    // Two 100-wide cards at 0 and 130 leave a 30 gap; the moving card snaps to 260 (next gap 30).
    const targets = [target("a", 0, 0), target("b", 130, 0)];
    const snap = snapToGuides({ box: { x: 254, y: 5, w: 100, h: 100 }, targets, threshold: 6 });
    expect(snap.dx).toBe(6);
    expect(snap.spacings).toContainEqual({ axis: "x", from: 230, to: 260, at: 55 });
  });

  it("repeats the gap on the left side too", () => {
    // Cards at 200 and 330 (gap 30): a new card to their left lands at 70.
    const targets = [target("a", 200, 0), target("b", 330, 0)];
    const snap = snapToGuides({ box: { x: 75, y: 0, w: 100, h: 100 }, targets, threshold: 6 });
    expect(snap.dx).toBe(-5);
    expect(snap.spacings).toContainEqual({ axis: "x", from: 170, to: 200, at: 50 });
  });

  it("works vertically as well", () => {
    const targets = [target("a", 0, 0, 100, 50), target("b", 0, 100, 100, 50)];
    // Gap between a and b is 50; the box snaps so the gap under b is also 50: y = 200.
    const snap = snapToGuides({ box: { x: 0, y: 196, w: 100, h: 50 }, targets, threshold: 6 });
    expect(snap.dy).toBe(4);
    expect(snap.spacings).toContainEqual({ axis: "y", from: 150, to: 200, at: 50 });
  });

  it("leaves a pinned axis untouched while still snapping the other", () => {
    const targets = [target("a", 0, 0), target("b", 0, 400)];
    const snap = snapToGuides({ box: { x: 3, y: 194, w: 100, h: 100 }, targets, threshold: 6, pinned: { x: true, y: false } });
    expect(snap.dx).toBe(0);
    expect(snap.dy).toBe(6);
  });

  it("does not snap spacing when the gap would be negative (overlap)", () => {
    const targets = [target("left", 0, 0), target("right", 150, 0)];
    const snap = snapToGuides({ box: { x: 20, y: 0, w: 100, h: 100 }, targets, threshold: 6 });
    expect(snap.spacings).toEqual([]);
  });

  it("threshold scales with zoom so the snap distance stays constant on screen", () => {
    expect(guideThreshold(1)).toBe(6);
    expect(guideThreshold(2)).toBe(3);
  });
});

describe("selectionBox", () => {
  it("bounds every dragged element at the proposed offset", () => {
    const origin = [target("a", 0, 0, 50, 50), target("b", 100, 100, 50, 50)];
    expect(selectionBox(origin, 10, -20)).toEqual({ x: 10, y: -20, w: 150, h: 150 });
  });
});

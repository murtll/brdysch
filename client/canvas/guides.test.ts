import { describe, expect, it } from "vitest";
import {
  guideThreshold,
  rectEdgeDistance,
  selectionBox,
  snapToGuides,
  type GuideRect,
} from "./guides";

const target = (id: string, x: number, y: number, w = 100, h = 100): GuideRect => ({ id, x, y, w, h });

describe("rectEdgeDistance", () => {
  it("measures exterior gap when boxes are separated along one axis", () => {
    expect(rectEdgeDistance({ x: 0, y: 0, w: 100, h: 100 }, { x: 130, y: 20, w: 100, h: 100 })).toBe(30);
    expect(rectEdgeDistance({ x: 20, y: 150, w: 50, h: 50 }, { x: 0, y: 0, w: 100, h: 100 })).toBe(50);
  });

  it("measures Euclidean gap when boxes are diagonally separated", () => {
    expect(rectEdgeDistance({ x: 0, y: 0, w: 10, h: 10 }, { x: 13, y: 14, w: 10, h: 10 })).toBe(5);
  });

  it("returns 0 when boundaries intersect (partial overlap)", () => {
    expect(rectEdgeDistance({ x: 0, y: 0, w: 100, h: 100 }, { x: 50, y: 50, w: 100, h: 100 })).toBe(0);
  });

  it("measures shortest inner edge-to-edge distance when one box is inside another", () => {
    const outer = { x: 0, y: 0, w: 1000, h: 800 };
    const inner = { x: 200, y: 30, w: 100, h: 100 };
    expect(rectEdgeDistance(inner, outer)).toBe(30);
    expect(rectEdgeDistance(outer, inner)).toBe(30);
  });
});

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

  it("prioritizes the nearest object even if a distant object has a smaller axis shift", () => {
    const box = { x: 100, y: 120, w: 100, h: 100 };
    const near = target("near", 104, 0); // gap = 20, shift = +4
    const far = target("far", 101, 2000); // gap = 1780, shift = +1
    const snap = snapToGuides({ box, targets: [far, near], threshold: 6 });
    expect(snap.dx).toBe(4);
    expect(snap.lines).toEqual([{ axis: "x", position: 104, from: 0, to: 220 }]);
  });

  it("does not extend an alignment line to distant collinear objects when a close one exists", () => {
    const box = { x: 100, y: 120, w: 100, h: 100 };
    const near = target("near", 100, 0); // gap = 20
    const far = target("far", 100, 1500); // gap = 1280
    const snap = snapToGuides({ box, targets: [near, far], threshold: 6 });
    expect(snap.lines).toEqual([{ axis: "x", position: 100, from: 0, to: 220 }]);
  });

  it("uses inner edge distance when inside a container so nearby siblings beat the container", () => {
    const container = target("container", 0, 0, 1000, 1000);
    // Container centre x = 500 (distance from box to container edges = 200).
    // Sibling at x = 446, y = 200 (distance from box = 20, shift = -4).
    const sibling = target("sibling", 446, 200, 100, 100);
    const box = { x: 450, y: 320, w: 100, h: 100 }; // box centre x = 500 (shift = 0 to container!)
    const snap = snapToGuides({ box, targets: [container, sibling], threshold: 6 });
    expect(snap.dx).toBe(-4);
    expect(snap.lines).toEqual([{ axis: "x", position: 446, from: 200, to: 420 }]);
  });

  it("snaps to the enclosing container edge when the selection is close to that edge", () => {
    const container = target("container", 0, 0, 1000, 1000);
    const farSibling = target("sibling", 400, 400, 100, 100); // dist > 300
    const box = { x: 4, y: 50, w: 100, h: 100 }; // 4px from container's left edge
    const snap = snapToGuides({ box, targets: [container, farSibling], threshold: 6 });
    expect(snap.dx).toBe(-4);
    expect(snap.lines).toContainEqual({ axis: "x", position: 0, from: 0, to: 1000 });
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
    expect(snap.dy).toBe(-5);
    expect(snap.spacings).toContainEqual({ axis: "x", from: 230, to: 260, at: 50 });
  });

  it("repeats the left-hand gap even when another object sits far to the right", () => {
    const targets = [target("a", 0, 0), target("b", 130, 0), target("farRight", 2000, 0)];
    const snap = snapToGuides({ box: { x: 256, y: 0, w: 100, h: 100 }, targets, threshold: 6 });
    expect(snap.dx).toBe(4);
    expect(snap.spacings).toEqual([
      { axis: "x", from: 100, to: 130, at: 50 },
      { axis: "x", from: 230, to: 260, at: 50 },
    ]);
  });

  it("shows all consecutive equal-spacing segments for a horizontal chain of 4+ objects", () => {
    const targets = [target("a", 0, 0), target("b", 130, 0), target("c", 260, 0)];
    const snap = snapToGuides({ box: { x: 386, y: 0, w: 100, h: 100 }, targets, threshold: 6 });
    expect(snap.dx).toBe(4);
    expect(snap.spacings).toEqual([
      { axis: "x", from: 100, to: 130, at: 50 },
      { axis: "x", from: 230, to: 260, at: 50 },
      { axis: "x", from: 360, to: 390, at: 50 },
    ]);
  });

  it("shows consecutive equal-spacing segments when inserting into the middle of a chain", () => {
    const targets = [
      target("a", 0, 0),
      target("b", 130, 0),
      target("d", 390, 0),
      target("e", 520, 0),
    ];
    const snap = snapToGuides({ box: { x: 257, y: 0, w: 100, h: 100 }, targets, threshold: 6 });
    expect(snap.dx).toBe(3);
    expect(snap.spacings).toEqual([
      { axis: "x", from: 100, to: 130, at: 50 },
      { axis: "x", from: 230, to: 260, at: 50 },
      { axis: "x", from: 360, to: 390, at: 50 },
      { axis: "x", from: 490, to: 520, at: 50 },
    ]);
  });

  it("repeats the gap on the left side too", () => {
    // Cards at 200 and 330 (gap 30): a new card to their left lands at 70.
    const targets = [target("a", 200, 0), target("b", 330, 0)];
    const snap = snapToGuides({ box: { x: 75, y: 0, w: 100, h: 100 }, targets, threshold: 6 });
    expect(snap.dx).toBe(-5);
    expect(snap.spacings).toContainEqual({ axis: "x", from: 170, to: 200, at: 50 });
  });

  it("works vertically with multiple consecutive objects", () => {
    const targets = [
      target("a", 0, 0, 100, 50),
      target("b", 0, 100, 100, 50),
      target("c", 0, 200, 100, 50),
    ];
    const snap = snapToGuides({ box: { x: 0, y: 296, w: 100, h: 50 }, targets, threshold: 6 });
    expect(snap.dy).toBe(4);
    expect(snap.spacings).toEqual([
      { axis: "y", from: 50, to: 100, at: 50 },
      { axis: "y", from: 150, to: 200, at: 50 },
      { axis: "y", from: 250, to: 300, at: 50 },
    ]);
  });

  it("shows both alignment lines and equal-spacing guides simultaneously in a 2D grid", () => {
    // Row 1: r1c1 (0,0), r1c2 (130,0), r1c3 (260,0)
    // Row 2: r2c1 (0,130), r2c2 (130,130) -> dragging r2c3 near (260,130)
    const targets = [
      target("r1c1", 0, 0),
      target("r1c2", 130, 0),
      target("r1c3", 260, 0),
      target("r2c1", 0, 130),
      target("r2c2", 130, 130),
    ];
    const snap = snapToGuides({ box: { x: 257, y: 128, w: 100, h: 100 }, targets, threshold: 6 });
    expect(snap.dx).toBe(3);
    expect(snap.dy).toBe(2);
    expect(snap.lines.some((line) => line.axis === "x")).toBe(true);
    expect(snap.lines.some((line) => line.axis === "y")).toBe(true);
    expect(snap.spacings).toEqual([
      { axis: "x", from: 100, to: 130, at: 180 },
      { axis: "x", from: 230, to: 260, at: 180 },
    ]);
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

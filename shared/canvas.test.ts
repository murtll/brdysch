import { describe, expect, it } from "vitest";
import {
  IDENTITY_VIEWPORT,
  clampZoom,
  fitRect,
  normalizeRect,
  normalizePoints,
  pointsBounds,
  rectsIntersect,
  scalePoints,
  scaleRectFromHandle,
  screenToWorld,
  snap,
  worldToScreen,
  zoomAt,
  zoomBy,
  type Handle,
  type Rect,
  type Viewport,
} from "./canvas";
import { HANDLES } from "./canvas";
import { GRID_SIZE, MAX_ZOOM, MIN_ZOOM, ZOOM_STEP } from "./constants";

describe("screenToWorld / worldToScreen", () => {
  it("round-trips at every zoom level", () => {
    for (const k of [0.1, 1, 4]) {
      const v: Viewport = { tx: 137.5, ty: -82.25, k };
      for (const [sx, sy] of [
        [0, 0],
        [640, 480],
        [-20, 1919],
      ]) {
        const world = screenToWorld(v, sx!, sy!);
        const back = worldToScreen(v, world.x, world.y);
        expect(back.x).toBeCloseTo(sx!, 9);
        expect(back.y).toBeCloseTo(sy!, 9);
      }
    }
  });

  it("follows the documented formulas", () => {
    expect(screenToWorld({ tx: 100, ty: 50, k: 2 }, 300, 250)).toEqual({ x: 100, y: 100 });
    expect(worldToScreen({ tx: 100, ty: 50, k: 2 }, 100, 100)).toEqual({ x: 300, y: 250 });
  });
});

describe("clampZoom", () => {
  it("clamps to the zoom bounds", () => {
    expect(clampZoom(0.001)).toBe(MIN_ZOOM);
    expect(clampZoom(10)).toBe(MAX_ZOOM);
    expect(clampZoom(MIN_ZOOM)).toBe(MIN_ZOOM);
    expect(clampZoom(MAX_ZOOM)).toBe(MAX_ZOOM);
  });
});

describe("zoomAt", () => {
  it("keeps the anchor's world point invariant at both zoom bounds", () => {
    const cases: { v: Viewport; anchor: { x: number; y: number }; nextK: number }[] = [
      { v: { tx: 40, ty: -10, k: 1 }, anchor: { x: 320, y: 240 }, nextK: MIN_ZOOM },
      { v: { tx: 40, ty: -10, k: 1 }, anchor: { x: 320, y: 240 }, nextK: MAX_ZOOM },
      { v: { tx: -612.5, ty: 88, k: 0.1 }, anchor: { x: 12, y: 900 }, nextK: MAX_ZOOM },
      { v: { tx: 5, ty: 5, k: 4 }, anchor: { x: 1200, y: 700 }, nextK: MIN_ZOOM },
    ];
    for (const c of cases) {
      const before = screenToWorld(c.v, c.anchor.x, c.anchor.y);
      const after = zoomAt(c.v, c.anchor, c.nextK);
      expect(after.k).toBe(clampZoom(c.nextK));
      const moved = screenToWorld(after, c.anchor.x, c.anchor.y);
      expect(Math.abs(moved.x - before.x)).toBeLessThanOrEqual(1e-9);
      expect(Math.abs(moved.y - before.y)).toBeLessThanOrEqual(1e-9);
    }
  });

  it("does not zoom past the bounds", () => {
    const v = { tx: 0, ty: 0, k: MAX_ZOOM };
    expect(zoomBy(v, { x: 0, y: 0 }, ZOOM_STEP).k).toBe(MAX_ZOOM);
    expect(zoomBy(IDENTITY_VIEWPORT, { x: 0, y: 0 }, 1 / ZOOM_STEP).k).toBeCloseTo(1 / ZOOM_STEP, 12);
    expect(zoomBy(IDENTITY_VIEWPORT, { x: 0, y: 0 }, 0.01).k).toBe(MIN_ZOOM);
  });
});

describe("fitRect", () => {
  it("centres the target inside the viewport surface", () => {
    const target: Rect = { x: 200, y: -100, w: 800, h: 400 };
    const size = { w: 1000, h: 700 };
    const v = fitRect(IDENTITY_VIEWPORT, target, size, 80);
    const centre = worldToScreen(v, target.x + target.w / 2, target.y + target.h / 2);
    expect(centre.x).toBeCloseTo(size.w / 2, 9);
    expect(centre.y).toBeCloseTo(size.h / 2, 9);
    expect(v.k).toBeCloseTo(Math.min((1000 - 160) / 800, (700 - 160) / 400), 9);
    // whole target fits inside the padded box
    const topLeft = worldToScreen(v, target.x, target.y);
    const bottomRight = worldToScreen(v, target.x + target.w, target.y + target.h);
    expect(topLeft.x).toBeGreaterThanOrEqual(79.999);
    expect(topLeft.y).toBeGreaterThanOrEqual(79.999);
    expect(bottomRight.x).toBeLessThanOrEqual(size.w - 79.999);
    expect(bottomRight.y).toBeLessThanOrEqual(size.h - 79.999);
  });

  it("falls back to k = 1 for a degenerate target", () => {
    const v = fitRect(IDENTITY_VIEWPORT, { x: 10, y: 10, w: 0, h: 0 }, { w: 800, h: 600 });
    expect(v.k).toBe(1);
    expect(v.tx).toBe(400 - 10);
  });
});

describe("normalizeRect", () => {
  it("handles inverted drags", () => {
    expect(normalizeRect(10, 20, 4, 8)).toEqual({ x: 4, y: 8, w: 6, h: 12 });
    expect(normalizeRect(4, 8, 10, 20)).toEqual({ x: 4, y: 8, w: 6, h: 12 });
    expect(normalizeRect(0, 0, 0, 0)).toEqual({ x: 0, y: 0, w: 0, h: 0 });
  });
});

describe("rectsIntersect", () => {
  it("is false for edge-adjacent rects", () => {
    const a: Rect = { x: 0, y: 0, w: 10, h: 10 };
    expect(rectsIntersect(a, { x: 10, y: 0, w: 10, h: 10 })).toBe(false);
    expect(rectsIntersect(a, { x: 0, y: 10, w: 10, h: 10 })).toBe(false);
  });

  it("is true for overlapping rects", () => {
    const a: Rect = { x: 0, y: 0, w: 10, h: 10 };
    expect(rectsIntersect(a, { x: 9, y: 9, w: 10, h: 10 })).toBe(true);
    expect(rectsIntersect(a, { x: 2, y: 2, w: 1, h: 1 })).toBe(true);
    expect(rectsIntersect(a, a)).toBe(true);
  });
});

describe("snap", () => {
  it("rounds to the 8 px grid", () => {
    expect(GRID_SIZE).toBe(8);
    expect(snap(0)).toBe(0);
    expect(snap(3)).toBe(0);
    expect(snap(4)).toBe(8);
    expect(snap(-13)).toBe(-16);
    expect(snap(101.4)).toBe(104);
    expect(snap(101.4, 1)).toBe(101);
  });
});

describe("scalePoints", () => {
  it("maps a line proportionally", () => {
    const line = [0, 0, 10, 20];
    expect(scalePoints(line, 2, 3)).toEqual([0, 0, 20, 60]);
    expect(scalePoints(line, 0.5, 0.5)).toEqual([0, 0, 5, 10]);
  });

  it("keeps an odd tail intact", () => {
    expect(scalePoints([1, 2, 3], 2, 2)).toEqual([2, 4, 6]);
  });
});

describe("scaleRectFromHandle", () => {
  const start: Rect = { x: 100, y: 100, w: 200, h: 100 };
  const min = { w: 60, h: 60 };
  const dx = 45;
  const dy = -25;

  const expected: Record<Handle, Rect> = {
    nw: { x: 145, y: 75, w: 155, h: 125 },
    n: { x: 100, y: 75, w: 200, h: 125 },
    ne: { x: 100, y: 75, w: 245, h: 125 },
    e: { x: 100, y: 100, w: 245, h: 100 },
    se: { x: 100, y: 100, w: 245, h: 75 },
    s: { x: 100, y: 100, w: 200, h: 75 },
    sw: { x: 145, y: 100, w: 155, h: 75 },
    w: { x: 145, y: 100, w: 155, h: 100 },
  };

  it("covers all 8 handles", () => {
    expect(HANDLES).toHaveLength(8);
    expect([...HANDLES].sort()).toEqual(["e", "n", "ne", "nw", "s", "se", "sw", "w"]);
  });

  it("moves only the handle's own edges", () => {
    for (const handle of HANDLES) {
      expect(scaleRectFromHandle(start, handle, dx, dy, min)).toEqual(expected[handle]);
    }
  });

  it("moves x only for w, nw and sw", () => {
    for (const handle of HANDLES) {
      const rect = scaleRectFromHandle(start, handle, dx, dy, min);
      const xMoves = handle === "w" || handle === "nw" || handle === "sw";
      expect(rect.x).toBe(xMoves ? start.x + dx : start.x);
    }
  });

  it("respects the minimum size when collapsing", () => {
    for (const handle of HANDLES) {
      const rect = scaleRectFromHandle(start, handle, 1000, 1000, min);
      expect(rect.w).toBeGreaterThanOrEqual(min.w);
      expect(rect.h).toBeGreaterThanOrEqual(min.h);
    }
    const west = scaleRectFromHandle(start, "w", 1000, 0, min);
    expect(west).toEqual({ x: start.x + start.w - min.w, y: 100, w: min.w, h: 100 });
    const north = scaleRectFromHandle(start, "n", 0, 1000, min);
    expect(north).toEqual({ x: 100, y: start.y + start.h - min.h, w: 200, h: min.h });
  });
});

describe("pointsBounds / normalizePoints", () => {
  it("computes the bbox of a flat point list", () => {
    expect(pointsBounds([0, 0, 10, -4, -2, 6])).toEqual({ x: -2, y: -4, w: 12, h: 10 });
    expect(pointsBounds([])).toEqual({ x: 0, y: 0, w: 0, h: 0 });
  });

  it("shifts points to a zero origin", () => {
    const out = normalizePoints([10, 10, 20, 30]);
    expect(out.rect).toEqual({ x: 10, y: 10, w: 10, h: 20 });
    expect(out.points).toEqual([0, 0, 10, 20]);
  });
});

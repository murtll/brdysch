import { createElement } from "@shared/elements";
import { describe, expect, it } from "vitest";
import {
  arrowSnapThresholds,
  snapMovedArrowEndpoints,
  snapPointToObjects,
  toArrowSnapTarget,
  type ArrowSnapTarget,
} from "./arrowSnap";

const rectTarget = (id: string, x: number, y: number, w = 100, h = 80): ArrowSnapTarget => ({
  id,
  kind: "shape",
  shape: "rect",
  x,
  y,
  w,
  h,
});

const thresholds = arrowSnapThresholds(1);

describe("snapPointToObjects", () => {
  it("snaps to rectangle corners", () => {
    const t = rectTarget("r", 100, 100, 120, 80);
    const hit = snapPointToObjects({ x: 225, y: 176 }, [t], thresholds);
    expect(hit.snapped).toBe(true);
    expect(hit.kind).toBe("vertex");
    expect(hit.point).toEqual({ x: 220, y: 180 });
  });

  it("snaps to rectangle side midpoints", () => {
    const t = rectTarget("r", 100, 100, 120, 80);
    const hit = snapPointToObjects({ x: 162, y: 95 }, [t], thresholds);
    expect(hit.snapped).toBe(true);
    expect(hit.kind).toBe("midpoint");
    expect(hit.point).toEqual({ x: 160, y: 100 });
  });

  it("snaps to rectangle borders away from corners and midpoints", () => {
    const t = rectTarget("r", 100, 100, 200, 100);
    const hit = snapPointToObjects({ x: 130, y: 96 }, [t], thresholds);
    expect(hit.snapped).toBe(true);
    expect(hit.kind).toBe("edge");
    expect(hit.point).toEqual({ x: 130, y: 100 });
  });

  it("prioritizes vertices and midpoints over borders when both are within threshold", () => {
    const t = rectTarget("r", 100, 100, 200, 100);
    // 1px from top border and 6px from top-left corner (100, 100)
    const hit = snapPointToObjects({ x: 106, y: 101 }, [t], thresholds);
    expect(hit.snapped).toBe(true);
    expect(hit.kind).toBe("vertex");
    expect(hit.point).toEqual({ x: 100, y: 100 });
  });

  it("snaps to diamond vertices and diagonal borders", () => {
    const diamond: ArrowSnapTarget = { id: "d", kind: "shape", shape: "diamond", x: 0, y: 0, w: 100, h: 100 };
    const topVertex = snapPointToObjects({ x: 52, y: 4 }, [diamond], thresholds);
    expect(topVertex.kind).toBe("vertex");
    expect(topVertex.point).toEqual({ x: 50, y: 0 });

    // Midpoint of top-right edge: (75, 25)
    const edgeMid = snapPointToObjects({ x: 76, y: 26 }, [diamond], thresholds);
    expect(edgeMid.kind).toBe("midpoint");
    expect(edgeMid.point).toEqual({ x: 75, y: 25 });

    // Point near top-right diagonal (y = x - 50): (65, 11) projects onto (63, 13)
    const borderHit = snapPointToObjects({ x: 65, y: 11 }, [diamond], thresholds);
    expect(borderHit.kind).toBe("edge");
    expect(borderHit.point.x).toBeCloseTo(63, 1);
    expect(borderHit.point.y).toBeCloseTo(13, 1);
  });

  it("snaps to triangle vertices and borders", () => {
    const tri: ArrowSnapTarget = { id: "t", kind: "shape", shape: "triangle", x: 0, y: 0, w: 100, h: 100 };
    const top = snapPointToObjects({ x: 48, y: 3 }, [tri], thresholds);
    expect(top.kind).toBe("vertex");
    expect(top.point).toEqual({ x: 50, y: 0 });

    const bottomMid = snapPointToObjects({ x: 52, y: 104 }, [tri], thresholds);
    expect(bottomMid.kind).toBe("midpoint");
    expect(bottomMid.point).toEqual({ x: 50, y: 100 });
  });

  it("snaps to ellipse cardinal points and curved perimeter", () => {
    const circle: ArrowSnapTarget = { id: "e", kind: "shape", shape: "ellipse", x: 0, y: 0, w: 100, h: 100 };
    const right = snapPointToObjects({ x: 104, y: 51 }, [circle], thresholds);
    expect(right.kind).toBe("vertex");
    expect(right.point).toEqual({ x: 100, y: 50 });

    // Point near 45 deg on circle (50 + 50*cos(pi/4), 50 + 50*sin(pi/4)) ≈ (85.35, 85.35)
    const border = snapPointToObjects({ x: 87, y: 87 }, [circle], thresholds);
    expect(border.kind).toBe("edge");
    expect(Math.hypot(border.point.x - 50, border.point.y - 50)).toBeCloseTo(50, 2);
  });

  it("snaps to other arrows' endpoints, midpoints, and segments", () => {
    const line: ArrowSnapTarget = {
      id: "l",
      kind: "arrow",
      x: 10,
      y: 20,
      w: 100,
      h: 8,
      points: [0, 0, 100, 0],
    };
    const startHit = snapPointToObjects({ x: 13, y: 24 }, [line], thresholds);
    expect(startHit.kind).toBe("vertex");
    expect(startHit.point).toEqual({ x: 10, y: 20 });

    const midHit = snapPointToObjects({ x: 61, y: 22 }, [line], thresholds);
    expect(midHit.kind).toBe("midpoint");
    expect(midHit.point).toEqual({ x: 60, y: 20 });

    const segHit = snapPointToObjects({ x: 35, y: 23 }, [line], thresholds);
    expect(segHit.kind).toBe("edge");
    expect(segHit.point).toEqual({ x: 35, y: 20 });
  });

  it("does not snap outside thresholds and scales thresholds by zoom", () => {
    const t = rectTarget("r", 100, 100, 100, 100);
    expect(snapPointToObjects({ x: 80, y: 100 }, [t], arrowSnapThresholds(1)).snapped).toBe(false);
    // At zoom 0.25, 10px screen = 40px world -> distance 20 snaps!
    expect(snapPointToObjects({ x: 80, y: 100 }, [t], arrowSnapThresholds(0.25)).snapped).toBe(true);
  });
});

describe("toArrowSnapTarget", () => {
  it("ignores freehand doodles and converts shapes, arrows, and images", () => {
    const freehand = createElement("freehand", {
      id: "f1",
      boardId: "b",
      createdBy: "u",
      x: 0,
      y: 0,
      data: { points: [0, 0, 10, 10] },
    });
    const shape = createElement("shape", {
      id: "s1",
      boardId: "b",
      createdBy: "u",
      x: 10,
      y: 20,
      data: { shape: "diamond" },
    });
    const image = createElement("image", {
      id: "i1",
      boardId: "b",
      createdBy: "u",
      x: 50,
      y: 60,
      w: 320,
      h: 240,
      data: { uploadId: "u1", url: "/uploads/u1.png", naturalW: 800, naturalH: 600, alt: "pic" },
    });
    expect(toArrowSnapTarget(freehand)).toBeNull();
    expect(toArrowSnapTarget(shape)).toMatchObject({ id: "s1", kind: "shape", shape: "diamond" });
    expect(toArrowSnapTarget(image)).toEqual({ id: "i1", kind: "image", x: 50, y: 60, w: 320, h: 240 });
  });

  it("uses the rendered object-contain bounds for uncropped letterboxed images and full box for cropped ones", () => {
    const letterboxed = createElement("image", {
      id: "i2",
      boardId: "b",
      createdBy: "u",
      x: 0,
      y: 0,
      w: 500,
      h: 240,
      data: { uploadId: "u2", url: "/uploads/u2.png", naturalW: 320, naturalH: 240, alt: "wide" },
    });
    expect(toArrowSnapTarget(letterboxed)).toEqual({ id: "i2", kind: "image", x: 90, y: 0, w: 320, h: 240 });

    const cropped = createElement("image", {
      id: "i3",
      boardId: "b",
      createdBy: "u",
      x: 0,
      y: 0,
      w: 500,
      h: 240,
      data: {
        uploadId: "u3",
        url: "/uploads/u3.png",
        naturalW: 320,
        naturalH: 240,
        alt: "cropped",
        crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 },
      },
    });
    expect(toArrowSnapTarget(cropped)).toEqual({ id: "i3", kind: "image", x: 0, y: 0, w: 500, h: 240 });

    const circleImg = createElement("image", {
      id: "i3c",
      boardId: "b",
      createdBy: "u",
      x: 0,
      y: 0,
      w: 200,
      h: 200,
      data: {
        uploadId: "u3c",
        url: "/uploads/u3c.png",
        naturalW: 200,
        naturalH: 200,
        alt: "circle",
        crop: { x: 0, y: 0, width: 1, height: 1, shape: "circle" },
      },
    });
    expect(toArrowSnapTarget(circleImg)).toEqual({
      id: "i3c",
      kind: "image",
      x: 0,
      y: 0,
      w: 200,
      h: 200,
      shape: "ellipse",
    });

    const diamondImg = createElement("image", {
      id: "i3d",
      boardId: "b",
      createdBy: "u",
      x: 0,
      y: 0,
      w: 200,
      h: 200,
      data: {
        uploadId: "u3d",
        url: "/uploads/u3d.png",
        naturalW: 200,
        naturalH: 200,
        alt: "diamond",
        crop: { x: 0, y: 0, width: 1, height: 1, shape: "diamond" },
      },
    });
    expect(toArrowSnapTarget(diamondImg)).toEqual({
      id: "i3d",
      kind: "image",
      x: 0,
      y: 0,
      w: 200,
      h: 200,
      shape: "diamond",
    });
  });

  it("snaps arrow endpoints and moved arrows to image corners, midpoints, and borders", () => {
    const image = createElement("image", {
      id: "img",
      boardId: "b",
      createdBy: "u",
      x: 100,
      y: 100,
      w: 200,
      h: 100,
      data: { uploadId: "u4", url: "/uploads/u4.png", naturalW: 400, naturalH: 200, alt: "pic" },
    });
    const target = toArrowSnapTarget(image)!;
    const corner = snapPointToObjects({ x: 96, y: 103 }, [target], thresholds);
    expect(corner.kind).toBe("vertex");
    expect(corner.point).toEqual({ x: 100, y: 100 });

    const mid = snapPointToObjects({ x: 202, y: 204 }, [target], thresholds);
    expect(mid.kind).toBe("midpoint");
    expect(mid.point).toEqual({ x: 200, y: 200 });

    const moved = snapMovedArrowEndpoints({ x: 296, y: 148 }, { x: 400, y: 250 }, [target], thresholds);
    expect(moved).not.toBeNull();
    expect(moved?.dx).toBe(4);
    expect(moved?.dy).toBe(2);
  });
});

describe("snapMovedArrowEndpoints", () => {
  it("snaps the whole moved line/arrow when either endpoint approaches an anchor", () => {
    const t = rectTarget("r", 100, 100, 100, 100);
    const snap = snapMovedArrowEndpoints(
      { x: 104, y: 97 }, // near top-left corner (100, 100)
      { x: 300, y: 300 },
      [t],
      thresholds,
    );
    expect(snap).not.toBeNull();
    expect(snap?.dx).toBe(-4);
    expect(snap?.dy).toBe(3);
  });
});

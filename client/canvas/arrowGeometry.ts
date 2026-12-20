// Geometry for an arrow element from the drag endpoints: shared by the creation gesture and the live
// preview so the preview is exactly what will be committed. Pure, no DOM.

import type { Vec2 } from "@shared/canvas";

export interface ArrowGeometry {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Relative to (x, y): [x1, y1, x2, y2]. */
  points: [number, number, number, number];
}

export function arrowGeometry(start: Vec2, end: Vec2): ArrowGeometry {
  const x = Math.min(start.x, end.x);
  const y = Math.min(start.y, end.y);
  const w = Math.abs(end.x - start.x);
  const h = Math.abs(end.y - start.y);
  return {
    x,
    y,
    w,
    h,
    points: [start.x - x, start.y - y, end.x - x, end.y - y],
  };
}

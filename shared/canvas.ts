// Viewport and geometry math. Pure functions, no DOM.

import { GRID_SIZE, MAX_ZOOM, MIN_ZOOM } from "./constants";

export interface Vec2 {
  x: number;
  y: number;
}

export interface Viewport {
  tx: number;
  ty: number;
  k: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

export const IDENTITY_VIEWPORT: Viewport = { tx: 0, ty: 0, k: 1 };

export function screenToWorld(v: Viewport, sx: number, sy: number): Vec2 {
  return { x: (sx - v.tx) / v.k, y: (sy - v.ty) / v.k };
}

export function worldToScreen(v: Viewport, wx: number, wy: number): Vec2 {
  return { x: wx * v.k + v.tx, y: wy * v.k + v.ty };
}

export function clampZoom(k: number): number {
  if (!Number.isFinite(k)) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));
}

// The world point under `anchor` (screen coords) stays fixed.
export function zoomAt(v: Viewport, anchor: Vec2, nextK: number): Viewport {
  const k = clampZoom(nextK);
  const ratio = k / v.k;
  return {
    k,
    tx: anchor.x - (anchor.x - v.tx) * ratio,
    ty: anchor.y - (anchor.y - v.ty) * ratio,
  };
}

export function zoomBy(v: Viewport, anchor: Vec2, factor: number): Viewport {
  return zoomAt(v, anchor, clampZoom(v.k * factor));
}

export function panBy(v: Viewport, dx: number, dy: number): Viewport {
  return { tx: v.tx + dx, ty: v.ty + dy, k: v.k };
}

export function fitRect(
  _v: Viewport,
  target: Rect,
  size: { w: number; h: number },
  padding = 80,
): Viewport {
  const p = padding;
  const availW = Math.max(1, size.w - 2 * p);
  const availH = Math.max(1, size.h - 2 * p);
  const k =
    target.w <= 0 || target.h <= 0 ? 1 : clampZoom(Math.min(availW / target.w, availH / target.h));
  return {
    k,
    tx: size.w / 2 - (target.x + target.w / 2) * k,
    ty: size.h / 2 - (target.y + target.h / 2) * k,
  };
}

export function normalizeRect(x1: number, y1: number, x2: number, y2: number): Rect {
  return {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    w: Math.abs(x2 - x1),
    h: Math.abs(y2 - y1),
  };
}

// Edge-adjacent rects do not intersect.
export function rectsIntersect(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export function pointInRect(p: Vec2, r: Rect): boolean {
  return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
}

export function snap(value: number, grid = GRID_SIZE): number {
  if (!Number.isFinite(value)) return 0;
  if (grid <= 0) return value;
  return Math.round(value / grid) * grid;
}

export function scalePoints(points: number[], sx: number, sy: number): number[] {
  const out: number[] = new Array<number>(points.length);
  for (let i = 0; i < points.length; i += 2) {
    out[i] = (points[i] ?? 0) * sx;
    if (i + 1 < points.length) out[i + 1] = (points[i + 1] ?? 0) * sy;
  }
  return out;
}

// Moves only the edges the handle owns; the opposite edge is the anchor.
export function scaleRectFromHandle(
  start: Rect,
  handle: Handle,
  dxWorld: number,
  dyWorld: number,
  min: { w: number; h: number },
): Rect {
  const west = handle === "w" || handle === "nw" || handle === "sw";
  const east = handle === "e" || handle === "ne" || handle === "se";
  const north = handle === "n" || handle === "ne" || handle === "nw";
  const south = handle === "s" || handle === "se" || handle === "sw";

  const right = start.x + start.w;
  const bottom = start.y + start.h;
  let left = west ? start.x + dxWorld : start.x;
  let top = north ? start.y + dyWorld : start.y;
  let r = east ? right + dxWorld : right;
  let b = south ? bottom + dyWorld : bottom;

  if (r - left < min.w) {
    if (west) left = r - min.w;
    else if (east) r = left + min.w;
  }
  if (b - top < min.h) {
    if (north) top = b - min.h;
    else if (south) b = top + min.h;
  }
  return { x: left, y: top, w: r - left, h: b - top };
}

export function isRectVisible(
  r: Rect,
  v: Viewport,
  size: { w: number; h: number },
): boolean {
  const origin = worldToScreen(v, r.x, r.y);
  return rectsIntersect(
    { x: origin.x, y: origin.y, w: r.w * v.k, h: r.h * v.k },
    { x: 0, y: 0, w: size.w, h: size.h },
  );
}

// Bounding box of a flat [x0,y0,x1,y1,…] point list; empty list → zero rect.
export function pointsBounds(points: number[]): Rect {
  if (points.length < 2) return { x: 0, y: 0, w: 0, h: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i + 1 < points.length; i += 2) {
    const x = points[i] ?? 0;
    const y = points[i + 1] ?? 0;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

// Shifts a point list so its bounding box starts at (0, 0); returns the old origin too.
export function normalizePoints(points: number[]): { rect: Rect; points: number[] } {
  const bounds = pointsBounds(points);
  const shifted: number[] = new Array<number>(points.length);
  for (let i = 0; i < points.length; i += 2) {
    shifted[i] = (points[i] ?? 0) - bounds.x;
    if (i + 1 < points.length) shifted[i + 1] = (points[i + 1] ?? 0) - bounds.y;
  }
  return { rect: bounds, points: shifted };
}

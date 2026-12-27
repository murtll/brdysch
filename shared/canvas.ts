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
// When `keepAspect` is true (Shift), scales uniformly around the opposite anchor.
export function scaleRectFromHandle(
  start: Rect,
  handle: Handle,
  dxWorld: number,
  dyWorld: number,
  min: { w: number; h: number },
  keepAspect = false,
): Rect {
  const west = handle === "w" || handle === "nw" || handle === "sw";
  const east = handle === "e" || handle === "ne" || handle === "se";
  const north = handle === "n" || handle === "ne" || handle === "nw";
  const south = handle === "s" || handle === "se" || handle === "sw";

  const right = start.x + start.w;
  const bottom = start.y + start.h;

  if (keepAspect && start.w > 0 && start.h > 0) {
    const minScale = Math.max(min.w / start.w, min.h / start.h);
    const horizontal = west || east;
    const vertical = north || south;
    let rawScale: number;
    if (horizontal && vertical) {
      const scaleX = (east ? start.w + dxWorld : start.w - dxWorld) / start.w;
      const scaleY = (south ? start.h + dyWorld : start.h - dyWorld) / start.h;
      rawScale = Math.abs(dxWorld) / start.w >= Math.abs(dyWorld) / start.h ? scaleX : scaleY;
    } else if (horizontal) {
      rawScale = (east ? start.w + dxWorld : start.w - dxWorld) / start.w;
    } else {
      rawScale = (south ? start.h + dyWorld : start.h - dyWorld) / start.h;
    }
    const scale = Math.max(minScale, rawScale);
    const w = start.w * scale;
    const h = start.h * scale;
    const x = west ? right - w : east ? start.x : start.x + (start.w - w) / 2;
    const y = north ? bottom - h : south ? start.y : start.y + (start.h - h) / 2;
    return { x, y, w, h };
  }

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

export interface ResizeOptions {
  keepAspect?: boolean;
  snapGrid?: number;
}

// Resize from a handle with optional aspect-ratio lock and grid snapping that keeps the anchor fixed.
export function resizeRectFromHandle(
  start: Rect,
  handle: Handle,
  dxWorld: number,
  dyWorld: number,
  min: { w: number; h: number },
  opts: ResizeOptions = {},
): Rect {
  const keepAspect = opts.keepAspect === true;
  const grid = opts.snapGrid ?? 0;
  if (grid <= 0) return scaleRectFromHandle(start, handle, dxWorld, dyWorld, min, keepAspect);

  const west = handle === "w" || handle === "nw" || handle === "sw";
  const east = handle === "e" || handle === "ne" || handle === "se";
  const north = handle === "n" || handle === "ne" || handle === "nw";
  const south = handle === "s" || handle === "se" || handle === "sw";
  const right = start.x + start.w;
  const bottom = start.y + start.h;

  if (keepAspect && start.w > 0 && start.h > 0) {
    const horizontal = west || east;
    const vertical = north || south;
    const useX =
      horizontal && (!vertical || Math.abs(dxWorld) / start.w >= Math.abs(dyWorld) / start.h);
    const snappedDx = useX
      ? east
        ? snap(right + dxWorld, grid) - right
        : snap(start.x + dxWorld, grid) - start.x
      : 0;
    const snappedDy = !useX
      ? south
        ? snap(bottom + dyWorld, grid) - bottom
        : snap(start.y + dyWorld, grid) - start.y
      : 0;
    return scaleRectFromHandle(start, handle, snappedDx, snappedDy, min, true);
  }

  let left = west ? snap(start.x + dxWorld, grid) : start.x;
  let top = north ? snap(start.y + dyWorld, grid) : start.y;
  let r = east ? snap(right + dxWorld, grid) : right;
  let b = south ? snap(bottom + dyWorld, grid) : bottom;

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

// Drag-to-create rectangle from `start` to `current`, optionally snapped and 1:1 locked (Shift).
export function dragCreateRect(
  start: Vec2,
  current: Vec2,
  opts: ResizeOptions = {},
): Rect {
  const grid = opts.snapGrid ?? 0;
  const sx = grid > 0 ? snap(start.x, grid) : start.x;
  const sy = grid > 0 ? snap(start.y, grid) : start.y;
  const cx = grid > 0 ? snap(current.x, grid) : current.x;
  const cy = grid > 0 ? snap(current.y, grid) : current.y;
  const dx = cx - sx;
  const dy = cy - sy;
  if (opts.keepAspect) {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    const ex = sx + (dx < 0 ? -side : side);
    const ey = sy + (dy < 0 ? -side : side);
    return normalizeRect(sx, sy, ex, ey);
  }
  return normalizeRect(sx, sy, cx, cy);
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

function clampRange(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function distSqPointToRect(px: number, py: number, r: Rect): number {
  const dx = px < r.x ? r.x - px : px > r.x + r.w ? px - (r.x + r.w) : 0;
  const dy = py < r.y ? r.y - py : py > r.y + r.h ? py - (r.y + r.h) : 0;
  return dx * dx + dy * dy;
}

function distSqPointToSegment(px: number, py: number, a: Vec2, b: Vec2): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lenSq = abx * abx + aby * aby;
  if (lenSq === 0) return (px - a.x) ** 2 + (py - a.y) ** 2;
  const t = clampRange(((px - a.x) * abx + (py - a.y) * aby) / lenSq, 0, 1);
  const cx = a.x + t * abx;
  const cy = a.y + t * aby;
  return (px - cx) ** 2 + (py - cy) ** 2;
}

export function segmentIntersectsRect(a: Vec2, b: Vec2, r: Rect): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const checks: [number, number][] = [
    [-dx, a.x - r.x],
    [dx, r.x + r.w - a.x],
    [-dy, a.y - r.y],
    [dy, r.y + r.h - a.y],
  ];
  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const t = q / p;
      if (p < 0) {
        if (t > t1) return false;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return false;
        if (t < t1) t1 = t;
      }
    }
  }
  return t0 <= t1;
}

export function segmentWithinRect(a: Vec2, b: Vec2, r: Rect, pad = 0): boolean {
  if (segmentIntersectsRect(a, b, r)) return true;
  if (pad <= 0) return false;
  const padSq = pad * pad;
  if (distSqPointToRect(a.x, a.y, r) <= padSq) return true;
  if (distSqPointToRect(b.x, b.y, r) <= padSq) return true;
  const rx2 = r.x + r.w;
  const ry2 = r.y + r.h;
  return (
    distSqPointToSegment(r.x, r.y, a, b) <= padSq ||
    distSqPointToSegment(rx2, r.y, a, b) <= padSq ||
    distSqPointToSegment(r.x, ry2, a, b) <= padSq ||
    distSqPointToSegment(rx2, ry2, a, b) <= padSq
  );
}

export function polylineWithinRect(
  originX: number,
  originY: number,
  points: readonly number[],
  r: Rect,
  pad = 0,
): boolean {
  if (points.length < 2) return false;
  if (points.length < 4) {
    const px = originX + (points[0] ?? 0);
    const py = originY + (points[1] ?? 0);
    return distSqPointToRect(px, py, r) <= Math.max(0, pad) ** 2;
  }
  for (let i = 0; i + 3 < points.length; i += 2) {
    const a: Vec2 = { x: originX + (points[i] ?? 0), y: originY + (points[i + 1] ?? 0) };
    const b: Vec2 = { x: originX + (points[i + 2] ?? 0), y: originY + (points[i + 3] ?? 0) };
    if (segmentWithinRect(a, b, r, pad)) return true;
  }
  return false;
}

function pointInEllipse(px: number, py: number, cx: number, cy: number, rx: number, ry: number): boolean {
  if (rx <= 0 || ry <= 0) return false;
  const nx = (px - cx) / rx;
  const ny = (py - cy) / ry;
  return nx * nx + ny * ny <= 1;
}

function ellipseBoundaryCrossesOrInsideRect(cx: number, cy: number, rx: number, ry: number, r: Rect): boolean {
  if (rx <= 0 || ry <= 0) return false;
  const rx2 = r.x + r.w;
  const ry2 = r.y + r.h;
  if (cx + rx >= r.x && cx + rx <= rx2 && cy >= r.y && cy <= ry2) return true;
  for (const y of [r.y, ry2]) {
    const ny = (y - cy) / ry;
    if (Math.abs(ny) <= 1) {
      const dx = rx * Math.sqrt(Math.max(0, 1 - ny * ny));
      if ((cx - dx >= r.x && cx - dx <= rx2) || (cx + dx >= r.x && cx + dx <= rx2)) return true;
    }
  }
  for (const x of [r.x, rx2]) {
    const nx = (x - cx) / rx;
    if (Math.abs(nx) <= 1) {
      const dy = ry * Math.sqrt(Math.max(0, 1 - nx * nx));
      if ((cy - dy >= r.y && cy - dy <= ry2) || (cy + dy >= r.y && cy + dy <= ry2)) return true;
    }
  }
  return false;
}

export function ellipseContourWithinRect(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  r: Rect,
  pad = 0,
): boolean {
  if (rx <= 0) return segmentWithinRect({ x: cx, y: cy - Math.max(0, ry) }, { x: cx, y: cy + Math.max(0, ry) }, r, pad);
  if (ry <= 0) return segmentWithinRect({ x: cx - rx, y: cy }, { x: cx + rx, y: cy }, r, pad);
  const p = Math.max(0, pad);
  const outerRx = rx + p;
  const outerRy = ry + p;
  const innerRx = Math.max(0, rx - p);
  const innerRy = Math.max(0, ry - p);
  if (ellipseBoundaryCrossesOrInsideRect(cx, cy, outerRx, outerRy, r)) return true;
  if (innerRx > 0 && innerRy > 0 && ellipseBoundaryCrossesOrInsideRect(cx, cy, innerRx, innerRy, r)) return true;
  if (ellipseBoundaryCrossesOrInsideRect(cx, cy, rx, ry, r)) return true;
  const rx2 = r.x + r.w;
  const ry2 = r.y + r.h;
  const corners: [number, number][] = [
    [r.x, r.y],
    [rx2, r.y],
    [r.x, ry2],
    [rx2, ry2],
  ];
  for (const [px, py] of corners) {
    if (pointInEllipse(px, py, cx, cy, outerRx, outerRy) && !pointInEllipse(px, py, cx, cy, innerRx, innerRy)) {
      return true;
    }
  }
  return false;
}

const CORNER_ARC_STEPS = 12;

export function roundedRectContourWithinRect(
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  r: Rect,
  pad = 0,
): boolean {
  const right = x + w;
  const bottom = y + h;
  const rx = radius > 0 ? Math.min(radius, w / 2, h / 2) : 0;
  if (rx <= 0) {
    const nw: Vec2 = { x, y };
    const ne: Vec2 = { x: right, y };
    const se: Vec2 = { x: right, y: bottom };
    const sw: Vec2 = { x, y: bottom };
    return (
      segmentWithinRect(nw, ne, r, pad) ||
      segmentWithinRect(ne, se, r, pad) ||
      segmentWithinRect(se, sw, r, pad) ||
      segmentWithinRect(sw, nw, r, pad)
    );
  }
  const straights: [Vec2, Vec2][] = [
    [{ x: x + rx, y }, { x: right - rx, y }],
    [{ x: right, y: y + rx }, { x: right, y: bottom - rx }],
    [{ x: right - rx, y: bottom }, { x: x + rx, y: bottom }],
    [{ x, y: bottom - rx }, { x, y: y + rx }],
  ];
  for (const [a, b] of straights) {
    if (segmentWithinRect(a, b, r, pad)) return true;
  }
  const arcs: { cx: number; cy: number; start: number }[] = [
    { cx: x + rx, cy: y + rx, start: Math.PI },
    { cx: right - rx, cy: y + rx, start: 1.5 * Math.PI },
    { cx: right - rx, cy: bottom - rx, start: 0 },
    { cx: x + rx, cy: bottom - rx, start: 0.5 * Math.PI },
  ];
  for (const arc of arcs) {
    let prev: Vec2 = {
      x: arc.cx + rx * Math.cos(arc.start),
      y: arc.cy + rx * Math.sin(arc.start),
    };
    for (let step = 1; step <= CORNER_ARC_STEPS; step += 1) {
      const angle = arc.start + (step / CORNER_ARC_STEPS) * (Math.PI / 2);
      const next: Vec2 = {
        x: arc.cx + rx * Math.cos(angle),
        y: arc.cy + rx * Math.sin(angle),
      };
      if (segmentWithinRect(prev, next, r, pad)) return true;
      prev = next;
    }
  }
  return false;
}

// Snapping for lines and arrows to object vertices (corners), side midpoints, and borders.
// Pure (no DOM, no stores) so the geometry is unit-testable.

import type { Vec2 } from "@shared/canvas";
import { isImageCropped } from "@shared/imageCrop";
import type { Element, ElementKind, ImageElement, ShapeElement } from "@shared/types";

export type PointSnapKind = "vertex" | "midpoint" | "edge";

export interface PointSnapFeedback {
  point: Vec2;
  kind: PointSnapKind;
  /** Discrete anchor points (corners & side midpoints) of the target object for subtle visual cues. */
  anchors: Vec2[];
}

export interface PointSnapResult {
  point: Vec2;
  snapped: boolean;
  kind: PointSnapKind | null;
  targetId: string | null;
  distance: number;
  feedback: PointSnapFeedback | null;
}

export interface ArrowSnapTarget {
  id: string;
  kind: ElementKind;
  x: number;
  y: number;
  w: number;
  h: number;
  shape?: ShapeElement["data"]["shape"];
  points?: readonly number[];
}

export interface ArrowSnapThresholds {
  pointThreshold: number;
  edgeThreshold: number;
}

export const ARROW_POINT_SNAP_PX = 10;
export const ARROW_EDGE_SNAP_PX = 7;

export function arrowSnapThresholds(zoom: number): ArrowSnapThresholds {
  const k = Math.max(0.05, zoom);
  return {
    pointThreshold: ARROW_POINT_SNAP_PX / k,
    edgeThreshold: ARROW_EDGE_SNAP_PX / k,
  };
}

function imageSnapRect(element: ImageElement): { x: number; y: number; w: number; h: number } {
  const { url, naturalW, naturalH, crop } = element.data;
  const cropped = isImageCropped(crop);
  if (cropped || !url || naturalW <= 0 || naturalH <= 0) {
    return { x: element.x, y: element.y, w: element.w, h: element.h };
  }
  const scale = Math.min(element.w / naturalW, element.h / naturalH);
  const w = naturalW * scale;
  const h = naturalH * scale;
  return {
    x: element.x + (element.w - w) / 2,
    y: element.y + (element.h - h) / 2,
    w,
    h,
  };
}

export function toArrowSnapTarget(element: Element): ArrowSnapTarget | null {
  if (element.kind === "freehand") return null;
  if (element.kind === "shape") {
    return {
      id: element.id,
      kind: element.kind,
      x: element.x,
      y: element.y,
      w: element.w,
      h: element.h,
      shape: element.data.shape,
    };
  }
  if (element.kind === "arrow") {
    return {
      id: element.id,
      kind: element.kind,
      x: element.x,
      y: element.y,
      w: element.w,
      h: element.h,
      points: element.data.points,
    };
  }
  if (element.kind === "image") {
    const rect = imageSnapRect(element);
    const cropShape = element.data.crop?.shape;
    const shape = cropShape === "circle" ? "ellipse" : cropShape === "diamond" ? "diamond" : undefined;
    return {
      id: element.id,
      kind: element.kind,
      ...rect,
      ...(shape ? { shape } : {}),
    };
  }
  return {
    id: element.id,
    kind: element.kind,
    x: element.x,
    y: element.y,
    w: element.w,
    h: element.h,
  };
}

function midpoint(a: Vec2, b: Vec2): Vec2 {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function targetGeometry(target: ArrowSnapTarget): {
  vertices: Vec2[];
  midpoints: Vec2[];
  segments: [Vec2, Vec2][];
  isEllipse: boolean;
} {
  const { x, y, w, h } = target;

  if (target.kind === "arrow") {
    const pts = target.points ?? [];
    if (pts.length < 4) {
      return { vertices: [], midpoints: [], segments: [], isEllipse: false };
    }
    const p1: Vec2 = { x: x + (pts[0] ?? 0), y: y + (pts[1] ?? 0) };
    const p2: Vec2 = { x: x + (pts[2] ?? 0), y: y + (pts[3] ?? 0) };
    return {
      vertices: [p1, p2],
      midpoints: [midpoint(p1, p2)],
      segments: [[p1, p2]],
      isEllipse: false,
    };
  }

  if ((target.kind === "shape" || target.kind === "image") && target.shape === "diamond") {
    const top: Vec2 = { x: x + w / 2, y };
    const right: Vec2 = { x: x + w, y: y + h / 2 };
    const bottom: Vec2 = { x: x + w / 2, y: y + h };
    const left: Vec2 = { x, y: y + h / 2 };
    return {
      vertices: [top, right, bottom, left],
      midpoints: [
        midpoint(top, right),
        midpoint(right, bottom),
        midpoint(bottom, left),
        midpoint(left, top),
      ],
      segments: [
        [top, right],
        [right, bottom],
        [bottom, left],
        [left, top],
      ],
      isEllipse: false,
    };
  }

  if (target.kind === "shape" && target.shape === "triangle") {
    const top: Vec2 = { x: x + w / 2, y };
    const bottomRight: Vec2 = { x: x + w, y: y + h };
    const bottomLeft: Vec2 = { x, y: y + h };
    return {
      vertices: [top, bottomRight, bottomLeft],
      midpoints: [
        midpoint(top, bottomRight),
        midpoint(bottomRight, bottomLeft),
        midpoint(bottomLeft, top),
      ],
      segments: [
        [top, bottomRight],
        [bottomRight, bottomLeft],
        [bottomLeft, top],
      ],
      isEllipse: false,
    };
  }

  if ((target.kind === "shape" || target.kind === "image") && target.shape === "ellipse") {
    const top: Vec2 = { x: x + w / 2, y };
    const right: Vec2 = { x: x + w, y: y + h / 2 };
    const bottom: Vec2 = { x: x + w / 2, y: y + h };
    const left: Vec2 = { x, y: y + h / 2 };
    return {
      vertices: [top, right, bottom, left],
      midpoints: [],
      segments: [],
      isEllipse: true,
    };
  }

  const nw: Vec2 = { x, y };
  const ne: Vec2 = { x: x + w, y };
  const se: Vec2 = { x: x + w, y: y + h };
  const sw: Vec2 = { x, y: y + h };
  return {
    vertices: [nw, ne, se, sw],
    midpoints: [
      midpoint(nw, ne),
      midpoint(ne, se),
      midpoint(se, sw),
      midpoint(sw, nw),
    ],
    segments: [
      [nw, ne],
      [ne, se],
      [se, sw],
      [sw, nw],
    ],
    isEllipse: false,
  };
}

function projectPointToSegment(p: Vec2, a: Vec2, b: Vec2): Vec2 {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lenSq = abx * abx + aby * aby;
  if (lenSq <= 1e-9) return { x: a.x, y: a.y };
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / lenSq));
  return { x: a.x + t * abx, y: a.y + t * aby };
}

function closestPointOnEllipse(p: Vec2, target: ArrowSnapTarget): Vec2 {
  const rx = target.w / 2;
  const ry = target.h / 2;
  const cx = target.x + rx;
  const cy = target.y + ry;
  if (rx <= 1e-6 || ry <= 1e-6) return { x: cx, y: cy };
  const dx = p.x - cx;
  const dy = p.y - cy;
  let t = Math.atan2(dy / ry, dx / rx);
  const cDiff = rx * rx - ry * ry;
  for (let i = 0; i < 3; i++) {
    const cos = Math.cos(t);
    const sin = Math.sin(t);
    const f = cDiff * cos * sin - dx * rx * sin + dy * ry * cos;
    const fp = cDiff * (cos * cos - sin * sin) - dx * rx * cos - dy * ry * sin;
    if (Math.abs(fp) <= 1e-9) break;
    const next = t - f / fp;
    if (Number.isFinite(next)) t = next;
  }
  return { x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) };
}

function closestBorderPoint(
  p: Vec2,
  target: ArrowSnapTarget,
  geom: ReturnType<typeof targetGeometry>,
): Vec2 | null {
  if (geom.isEllipse) {
    return closestPointOnEllipse(p, target);
  }
  let best: Vec2 | null = null;
  let bestDistSq = Infinity;
  for (const [a, b] of geom.segments) {
    const candidate = projectPointToSegment(p, a, b);
    const dx = candidate.x - p.x;
    const dy = candidate.y - p.y;
    const distSq = dx * dx + dy * dy;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      best = candidate;
    }
  }
  return best;
}

/**
 * Snaps a world point (e.g. a line/arrow endpoint) to the nearest object's vertex (corner),
 * side midpoint, or border. Vertices and side midpoints always take priority over borders.
 */
export function snapPointToObjects(
  point: Vec2,
  targets: readonly ArrowSnapTarget[],
  thresholds: ArrowSnapThresholds,
): PointSnapResult {
  const { pointThreshold, edgeThreshold } = thresholds;
  if (targets.length === 0 || (pointThreshold <= 0 && edgeThreshold <= 0)) {
    return { point, snapped: false, kind: null, targetId: null, distance: Infinity, feedback: null };
  }

  let bestAnchor: {
    point: Vec2;
    kind: "vertex" | "midpoint";
    targetId: string;
    distance: number;
    anchors: Vec2[];
  } | null = null;

  let bestEdge: {
    point: Vec2;
    targetId: string;
    distance: number;
    anchors: Vec2[];
  } | null = null;

  const maxRadius = Math.max(pointThreshold, edgeThreshold);

  for (const target of targets) {
    // Quick AABB reject before computing shape vertices/projections.
    if (
      point.x < target.x - maxRadius ||
      point.x > target.x + target.w + maxRadius ||
      point.y < target.y - maxRadius ||
      point.y > target.y + target.h + maxRadius
    ) {
      continue;
    }

    const geom = targetGeometry(target);
    const allAnchors = [...geom.vertices, ...geom.midpoints];

    if (pointThreshold > 0) {
      for (const vertex of geom.vertices) {
        const distance = Math.hypot(vertex.x - point.x, vertex.y - point.y);
        if (distance > pointThreshold) continue;
        if (bestAnchor === null || distance < bestAnchor.distance - 1e-6) {
          bestAnchor = { point: vertex, kind: "vertex", targetId: target.id, distance, anchors: allAnchors };
        }
      }
      for (const mid of geom.midpoints) {
        const distance = Math.hypot(mid.x - point.x, mid.y - point.y);
        if (distance > pointThreshold) continue;
        if (
          bestAnchor === null ||
          distance < bestAnchor.distance - 1e-6 ||
          (Math.abs(distance - bestAnchor.distance) <= 1e-6 && bestAnchor.kind === "midpoint" && distance < bestAnchor.distance)
        ) {
          bestAnchor = { point: mid, kind: "midpoint", targetId: target.id, distance, anchors: allAnchors };
        }
      }
    }

    if (bestAnchor === null && edgeThreshold > 0) {
      const borderPt = closestBorderPoint(point, target, geom);
      if (borderPt) {
        const distance = Math.hypot(borderPt.x - point.x, borderPt.y - point.y);
        if (distance <= edgeThreshold && (bestEdge === null || distance < bestEdge.distance)) {
          bestEdge = { point: borderPt, targetId: target.id, distance, anchors: allAnchors };
        }
      }
    }
  }

  if (bestAnchor !== null) {
    return {
      point: bestAnchor.point,
      snapped: true,
      kind: bestAnchor.kind,
      targetId: bestAnchor.targetId,
      distance: bestAnchor.distance,
      feedback: { point: bestAnchor.point, kind: bestAnchor.kind, anchors: bestAnchor.anchors },
    };
  }

  if (bestEdge !== null) {
    return {
      point: bestEdge.point,
      snapped: true,
      kind: "edge",
      targetId: bestEdge.targetId,
      distance: bestEdge.distance,
      feedback: { point: bestEdge.point, kind: "edge", anchors: bestEdge.anchors },
    };
  }

  return { point, snapped: false, kind: null, targetId: null, distance: Infinity, feedback: null };
}

/**
 * Checks whether either endpoint of a moved line/arrow snaps to a target object's vertex, midpoint,
 * or border, returning the translation delta to apply to the whole line/arrow.
 */
export function snapMovedArrowEndpoints(
  p1: Vec2,
  p2: Vec2,
  targets: readonly ArrowSnapTarget[],
  thresholds: ArrowSnapThresholds,
): { dx: number; dy: number; feedback: PointSnapFeedback } | null {
  const s1 = snapPointToObjects(p1, targets, thresholds);
  const s2 = snapPointToObjects(p2, targets, thresholds);
  if (!s1.snapped && !s2.snapped) return null;

  const rank = (kind: PointSnapKind | null): number =>
    kind === "vertex" || kind === "midpoint" ? 0 : kind === "edge" ? 1 : 2;

  const useFirst =
    s1.snapped &&
    (!s2.snapped ||
      rank(s1.kind) < rank(s2.kind) ||
      (rank(s1.kind) === rank(s2.kind) && s1.distance <= s2.distance));

  if (useFirst && s1.feedback) {
    return { dx: s1.point.x - p1.x, dy: s1.point.y - p1.y, feedback: s1.feedback };
  }
  if (s2.snapped && s2.feedback) {
    return { dx: s2.point.x - p2.x, dy: s2.point.y - p2.y, feedback: s2.feedback };
  }
  return null;
}

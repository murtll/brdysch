// Smart guides for moving a selection: edge/centre alignment with other elements and equal-gap
// spacing between them. Pure (no DOM, no stores) so the snap math is unit-testable.

import type { Rect } from "@shared/canvas";

export type GuideAxis = "x" | "y";

export interface GuideRect extends Rect {
  id?: string;
}

/** One alignment line in world coordinates; `position` is x for a vertical line and y for a horizontal one. */
export interface GuideLine {
  axis: GuideAxis;
  position: number;
  from: number;
  to: number;
}

/** One gap measured between two objects on `axis`, drawn across `at` (the perpendicular coordinate). */
export interface SpacingSegment {
  axis: GuideAxis;
  from: number;
  to: number;
  at: number;
}

export interface GuideSnap {
  dx: number;
  dy: number;
  lines: GuideLine[];
  spacings: SpacingSegment[];
}

export interface GuideInput {
  /** Bounding box of the moving selection at its un-snapped proposed position. */
  box: Rect;
  /** Live rects of every element that is not part of the gesture. */
  targets: readonly GuideRect[];
  /** Maximum snap distance in world units (screen px divided by zoom). */
  threshold: number;
  /** Whether the selection is already aligned on an axis (grid snap that must stay aligned). */
  pinned?: { x: boolean; y: boolean };
}

const EPSILON = 0.5;

function anchors(start: number, size: number): number[] {
  return [start, start + size / 2, start + size];
}

function overlaps(aStart: number, aSize: number, bStart: number, bSize: number): boolean {
  return aStart < bStart + bSize && aStart + aSize > bStart;
}

/**
 * Nearest alignment shift on one axis. Returns the shift and the coordinate that the line sits on.
 */
function alignAxis(
  box: Rect,
  targets: readonly GuideRect[],
  axis: GuideAxis,
  threshold: number,
): { shift: number; position: number } | null {
  const start = axis === "x" ? box.x : box.y;
  const size = axis === "x" ? box.w : box.h;
  const dragged = anchors(start, size);
  let best: { shift: number; position: number; distance: number } | null = null;
  for (const target of targets) {
    const tStart = axis === "x" ? target.x : target.y;
    const tSize = axis === "x" ? target.w : target.h;
    const targetAnchors = anchors(tStart, tSize);
    for (const targetAnchor of targetAnchors) {
      for (const draggedAnchor of dragged) {
        const shift = targetAnchor - draggedAnchor;
        const distance = Math.abs(shift);
        if (distance > threshold) continue;
        if (best === null || distance < best.distance - 1e-6) {
          best = { shift, position: targetAnchor, distance };
        }
      }
    }
  }
  return best === null ? null : { shift: best.shift, position: best.position };
}

function alignmentLine(
  box: Rect,
  targets: readonly GuideRect[],
  axis: GuideAxis,
  position: number,
): GuideLine | null {
  const boxStart = axis === "x" ? box.x : box.y;
  const boxSize = axis === "x" ? box.w : box.h;
  if (!anchors(boxStart, boxSize).some((anchor) => Math.abs(anchor - position) <= EPSILON)) return null;
  let from = axis === "x" ? box.y : box.x;
  let to = axis === "x" ? box.y + box.h : box.x + box.w;
  let hit = false;
  for (const target of targets) {
    const tStart = axis === "x" ? target.x : target.y;
    const tSize = axis === "x" ? target.w : target.h;
    if (!anchors(tStart, tSize).some((anchor) => Math.abs(anchor - position) <= EPSILON)) continue;
    if (axis === "x") {
      from = Math.min(from, target.y);
      to = Math.max(to, target.y + target.h);
    } else {
      from = Math.min(from, target.x);
      to = Math.max(to, target.x + target.w);
    }
    hit = true;
  }
  return hit ? { axis, position, from, to } : null;
}

interface RowNeighbor {
  rect: GuideRect;
  start: number;
  end: number;
}

function spacingAxis(
  box: Rect,
  targets: readonly GuideRect[],
  axis: GuideAxis,
  threshold: number,
): { shift: number; segments: SpacingSegment[] } | null {
  const boxStart = axis === "x" ? box.x : box.y;
  const boxSize = axis === "x" ? box.w : box.h;
  const boxEnd = boxStart + boxSize;
  const perpStart = axis === "x" ? box.y : box.x;
  const perpSize = axis === "x" ? box.h : box.w;
  const at = axis === "x" ? box.y + box.h / 2 : box.x + box.w / 2;
  const row: RowNeighbor[] = [];
  for (const target of targets) {
    const pStart = axis === "x" ? target.y : target.x;
    const pSize = axis === "x" ? target.h : target.w;
    if (!overlaps(perpStart, perpSize, pStart, pSize)) continue;
    const start = axis === "x" ? target.x : target.y;
    const size = axis === "x" ? target.w : target.h;
    row.push({ rect: target, start, end: start + size });
  }
  row.sort((a, b) => a.start - b.start);
  const before = row.filter((item) => item.end <= boxStart + EPSILON);
  const after = row.filter((item) => item.start >= boxEnd - EPSILON);
  const prev = before.at(-1);
  const prev2 = before.at(-2);
  const next = after[0];
  const next2 = after[1];

  const segment = (from: number, to: number): SpacingSegment => ({ axis, from, to, at });

  // Between two neighbours: centre the box so both gaps are equal.
  if (prev && next) {
    const gap = (next.start - prev.end - boxSize) / 2;
    if (gap < 0) return null;
    const shift = prev.end + gap - boxStart;
    if (Math.abs(shift) > threshold) return null;
    return {
      shift,
      segments: [segment(prev.end, prev.end + gap), segment(boxEnd + shift, next.start)],
    };
  }
  // Only a left neighbour: repeat the gap that the neighbour already has to its own left sibling.
  if (prev && prev2) {
    const gap = prev.start - prev2.end;
    if (gap < 0) return null;
    const shift = prev.end + gap - boxStart;
    if (Math.abs(shift) > threshold) return null;
    return { shift, segments: [segment(prev2.end, prev.start), segment(prev.end, prev.end + gap)] };
  }
  // Only a right neighbour: repeat the gap to its right sibling.
  if (next && next2) {
    const gap = next2.start - next.end;
    if (gap < 0) return null;
    const shift = next.start - gap - boxSize - boxStart;
    if (Math.abs(shift) > threshold) return null;
    return {
      shift,
      segments: [segment(next.start - gap, next.start), segment(next.end, next2.start)],
    };
  }
  return null;
}

/**
 * Snaps a proposed selection box to nearby alignment lines and equal spacings. `box` is the moving
 * selection's bounding box at the raw proposed position; the returned dx/dy are the corrections to
 * add to the gesture delta.
 */
export function snapToGuides(input: GuideInput): GuideSnap {
  const { box, targets, threshold } = input;
  if (threshold <= 0 || targets.length === 0) {
    return { dx: 0, dy: 0, lines: [], spacings: [] };
  }
  const lines: GuideLine[] = [];
  const spacings: SpacingSegment[] = [];

  let dx = 0;
  let dy = 0;

  if (!input.pinned?.x) {
    const hit = alignAxis(box, targets, "x", threshold);
    if (hit) {
      dx = hit.shift;
      const snapped = { ...box, x: box.x + dx };
      const line = alignmentLine(snapped, targets, "x", hit.position);
      if (line) lines.push(line);
    } else {
      const space = spacingAxis(box, targets, "x", threshold);
      if (space) {
        dx = space.shift;
        spacings.push(...space.segments);
      }
    }
  }
  if (!input.pinned?.y) {
    const hit = alignAxis(box, targets, "y", threshold);
    if (hit) {
      dy = hit.shift;
      const snapped = { ...box, y: box.y + dy };
      const line = alignmentLine(snapped, targets, "y", hit.position);
      if (line) lines.push(line);
    } else {
      const space = spacingAxis(box, targets, "y", threshold);
      if (space) {
        dy = space.shift;
        spacings.push(...space.segments);
      }
    }
  }

  return { dx, dy, lines, spacings };
}

/** Bounding box of the moving elements at the proposed offset. */
export function selectionBox(origin: readonly GuideRect[], dx: number, dy: number): Rect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const item of origin) {
    minX = Math.min(minX, item.x + dx);
    minY = Math.min(minY, item.y + dy);
    maxX = Math.max(maxX, item.x + item.w + dx);
    maxY = Math.max(maxY, item.y + item.h + dy);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/** Screen-space snap distance, converted to world units at the current zoom. */
export const GUIDE_THRESHOLD_PX = 6;

export function guideThreshold(zoom: number): number {
  return GUIDE_THRESHOLD_PX / Math.max(0.05, zoom);
}

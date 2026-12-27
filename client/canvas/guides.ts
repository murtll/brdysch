// Smart guides for moving a selection: edge/centre alignment with nearest elements and equal-gap
// spacing chains between them. Pure (no DOM, no stores) so the snap math is unit-testable.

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
const NEAREST_TIER_RATIO = 1.5;
const NEAREST_TIER_PAD = 20;

function anchors(start: number, size: number): number[] {
  return [start, start + size / 2, start + size];
}

function overlaps(aStart: number, aSize: number, bStart: number, bSize: number): boolean {
  return aStart < bStart + bSize && aStart + aSize > bStart;
}

function nearestTierCutoff(minDistance: number): number {
  return Math.max(minDistance * NEAREST_TIER_RATIO, minDistance + NEAREST_TIER_PAD);
}

/**
 * Edge-to-edge distance between two rectangles. When one rectangle is completely inside the other,
 * measures the shortest distance from the inner box's edges to the enclosing box's edges.
 */
export function rectEdgeDistance(a: Rect, b: Rect): number {
  const ax2 = a.x + a.w;
  const ay2 = a.y + a.h;
  const bx2 = b.x + b.w;
  const by2 = b.y + b.h;

  const gapX = Math.max(0, b.x - ax2, a.x - bx2);
  const gapY = Math.max(0, b.y - ay2, a.y - by2);
  if (gapX > 0 || gapY > 0) return Math.hypot(gapX, gapY);

  const aInB = a.x >= b.x && ax2 <= bx2 && a.y >= b.y && ay2 <= by2;
  if (aInB) {
    return Math.min(a.x - b.x, bx2 - ax2, a.y - b.y, by2 - ay2);
  }
  const bInA = b.x >= a.x && bx2 <= ax2 && b.y >= a.y && by2 <= ay2;
  if (bInA) {
    return Math.min(b.x - a.x, ax2 - bx2, b.y - a.y, ay2 - by2);
  }
  return 0;
}

interface AlignCandidate {
  shift: number;
  position: number;
  anchorDistance: number;
  edgeDistance: number;
}

/**
 * Nearest alignment shift on one axis, prioritizing the closest objects by edge-to-edge distance.
 */
function alignAxis(
  box: Rect,
  targets: readonly GuideRect[],
  axis: GuideAxis,
  threshold: number,
): { shift: number; position: number; edgeDistance: number } | null {
  const start = axis === "x" ? box.x : box.y;
  const size = axis === "x" ? box.w : box.h;
  const dragged = anchors(start, size);
  const candidates: AlignCandidate[] = [];
  let minEdgeDistance = Infinity;

  for (const target of targets) {
    const tStart = axis === "x" ? target.x : target.y;
    const tSize = axis === "x" ? target.w : target.h;
    const targetAnchors = anchors(tStart, tSize);
    let targetBest: { shift: number; position: number; anchorDistance: number } | null = null;
    for (const targetAnchor of targetAnchors) {
      for (const draggedAnchor of dragged) {
        const shift = targetAnchor - draggedAnchor;
        const anchorDistance = Math.abs(shift);
        if (anchorDistance > threshold) continue;
        if (targetBest === null || anchorDistance < targetBest.anchorDistance - 1e-6) {
          targetBest = { shift, position: targetAnchor, anchorDistance };
        }
      }
    }
    if (targetBest === null) continue;
    const edgeDistance = rectEdgeDistance(box, target);
    if (edgeDistance < minEdgeDistance) minEdgeDistance = edgeDistance;
    candidates.push({ ...targetBest, edgeDistance });
  }

  if (candidates.length === 0) return null;
  const cutoff = nearestTierCutoff(minEdgeDistance);
  let best: AlignCandidate | null = null;
  for (const candidate of candidates) {
    if (candidate.edgeDistance > cutoff) continue;
    if (
      best === null ||
      candidate.anchorDistance < best.anchorDistance - 1e-6 ||
      (Math.abs(candidate.anchorDistance - best.anchorDistance) <= 1e-6 &&
        candidate.edgeDistance < best.edgeDistance)
    ) {
      best = candidate;
    }
  }
  return best === null
    ? null
    : { shift: best.shift, position: best.position, edgeDistance: best.edgeDistance };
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

  const matching: { target: GuideRect; edgeDistance: number }[] = [];
  let minEdgeDistance = Infinity;
  for (const target of targets) {
    const tStart = axis === "x" ? target.x : target.y;
    const tSize = axis === "x" ? target.w : target.h;
    if (!anchors(tStart, tSize).some((anchor) => Math.abs(anchor - position) <= EPSILON)) continue;
    const edgeDistance = rectEdgeDistance(box, target);
    if (edgeDistance < minEdgeDistance) minEdgeDistance = edgeDistance;
    matching.push({ target, edgeDistance });
  }
  if (matching.length === 0) return null;

  const cutoff = nearestTierCutoff(minEdgeDistance);
  let from = axis === "x" ? box.y : box.x;
  let to = axis === "x" ? box.y + box.h : box.x + box.w;
  for (const { target, edgeDistance } of matching) {
    if (edgeDistance > cutoff) continue;
    if (axis === "x") {
      from = Math.min(from, target.y);
      to = Math.max(to, target.y + target.h);
    } else {
      from = Math.min(from, target.x);
      to = Math.max(to, target.x + target.w);
    }
  }
  return { axis, position, from, to };
}

interface RowNeighbor {
  rect: GuideRect;
  start: number;
  end: number;
  pStart: number;
  pEnd: number;
}

function rowNeighbors(box: Rect, targets: readonly GuideRect[], axis: GuideAxis): RowNeighbor[] {
  const perpStart = axis === "x" ? box.y : box.x;
  const perpSize = axis === "x" ? box.h : box.w;
  const row: RowNeighbor[] = [];
  for (const target of targets) {
    const pStart = axis === "x" ? target.y : target.x;
    const pSize = axis === "x" ? target.h : target.w;
    if (!overlaps(perpStart, perpSize, pStart, pSize)) continue;
    const start = axis === "x" ? target.x : target.y;
    const size = axis === "x" ? target.w : target.h;
    row.push({ rect: target, start, end: start + size, pStart, pEnd: pStart + pSize });
  }
  return row;
}

function buildBeforeChain(
  row: readonly RowNeighbor[],
  boxStart: number,
  perpStart: number,
  perpEnd: number,
): RowNeighbor[] {
  const chain: RowNeighbor[] = [];
  const used = new Set<RowNeighbor>();
  let cursor = boxStart;
  while (true) {
    let best: RowNeighbor | null = null;
    let bestOverlap = -1;
    for (const item of row) {
      if (used.has(item)) continue;
      if (item.end > cursor + EPSILON) continue;
      const ov = Math.min(perpEnd, item.pEnd) - Math.max(perpStart, item.pStart);
      if (
        best === null ||
        item.end > best.end + EPSILON ||
        (Math.abs(item.end - best.end) <= EPSILON && ov > bestOverlap)
      ) {
        best = item;
        bestOverlap = ov;
      }
    }
    if (best === null) break;
    chain.push(best);
    used.add(best);
    cursor = best.start;
  }
  return chain;
}

function buildAfterChain(
  row: readonly RowNeighbor[],
  boxEnd: number,
  perpStart: number,
  perpEnd: number,
): RowNeighbor[] {
  const chain: RowNeighbor[] = [];
  const used = new Set<RowNeighbor>();
  let cursor = boxEnd;
  while (true) {
    let best: RowNeighbor | null = null;
    let bestOverlap = -1;
    for (const item of row) {
      if (used.has(item)) continue;
      if (item.start < cursor - EPSILON) continue;
      const ov = Math.min(perpEnd, item.pEnd) - Math.max(perpStart, item.pStart);
      if (
        best === null ||
        item.start < best.start - EPSILON ||
        (Math.abs(item.start - best.start) <= EPSILON && ov > bestOverlap)
      ) {
        best = item;
        bestOverlap = ov;
      }
    }
    if (best === null) break;
    chain.push(best);
    used.add(best);
    cursor = best.end;
  }
  return chain;
}

function spacingAxis(
  box: Rect,
  targets: readonly GuideRect[],
  axis: GuideAxis,
  threshold: number,
): { shift: number; edgeDistance: number } | null {
  const boxStart = axis === "x" ? box.x : box.y;
  const boxSize = axis === "x" ? box.w : box.h;
  const boxEnd = boxStart + boxSize;
  const perpStart = axis === "x" ? box.y : box.x;
  const perpEnd = perpStart + (axis === "x" ? box.h : box.w);

  const row = rowNeighbors(box, targets, axis);
  const before = buildBeforeChain(row, boxStart, perpStart, perpEnd);
  const after = buildAfterChain(row, boxEnd, perpStart, perpEnd);

  const prev = before[0];
  const prev2 = before[1];
  const next = after[0];
  const next2 = after[1];

  const candidates: { shift: number; edgeDistance: number }[] = [];

  if (prev && next) {
    const gap = (next.start - prev.end - boxSize) / 2;
    if (gap > EPSILON) {
      const shift = prev.end + gap - boxStart;
      if (Math.abs(shift) <= threshold) {
        candidates.push({
          shift,
          edgeDistance: Math.min(rectEdgeDistance(box, prev.rect), rectEdgeDistance(box, next.rect)),
        });
      }
    }
  }
  if (prev && prev2) {
    const gap = prev.start - prev2.end;
    if (gap > EPSILON) {
      const shift = prev.end + gap - boxStart;
      if (Math.abs(shift) <= threshold) {
        candidates.push({ shift, edgeDistance: rectEdgeDistance(box, prev.rect) });
      }
    }
  }
  if (next && next2) {
    const gap = next2.start - next.end;
    if (gap > EPSILON) {
      const shift = next.start - gap - boxSize - boxStart;
      if (Math.abs(shift) <= threshold) {
        candidates.push({ shift, edgeDistance: rectEdgeDistance(box, next.rect) });
      }
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort(
    (a, b) => Math.abs(a.shift) - Math.abs(b.shift) || a.edgeDistance - b.edgeDistance,
  );
  return candidates[0] ?? null;
}

function segmentAt(
  perpCenter: number,
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
): number {
  const ovStart = Math.max(aStart, bStart);
  const ovEnd = Math.min(aEnd, bEnd);
  if (perpCenter >= ovStart && perpCenter <= ovEnd) return perpCenter;
  return (ovStart + ovEnd) / 2;
}

/**
 * Collects all consecutive equal-gap segments adjacent to `box` on `axis`, extending along both
 * directions while the gap matches.
 */
function collectSpacingSegments(
  box: Rect,
  targets: readonly GuideRect[],
  axis: GuideAxis,
): SpacingSegment[] {
  const boxStart = axis === "x" ? box.x : box.y;
  const boxSize = axis === "x" ? box.w : box.h;
  const boxEnd = boxStart + boxSize;
  const perpStart = axis === "x" ? box.y : box.x;
  const perpEnd = perpStart + (axis === "x" ? box.h : box.w);
  const perpCenter = (perpStart + perpEnd) / 2;

  const row = rowNeighbors(box, targets, axis);
  const before = buildBeforeChain(row, boxStart, perpStart, perpEnd);
  const after = buildAfterChain(row, boxEnd, perpStart, perpEnd);

  const prev = before[0];
  const prev2 = before[1];
  const next = after[0];
  const next2 = after[1];

  const gapLeft = prev ? boxStart - prev.end : null;
  const gapRight = next ? next.start - boxEnd : null;
  const gapPrevChain = prev && prev2 ? prev.start - prev2.end : null;
  const gapNextChain = next && next2 ? next2.start - next.end : null;

  let gap: number | null = null;
  let includeLeft = false;
  let includeRight = false;

  if (
    gapLeft !== null &&
    gapRight !== null &&
    gapLeft > EPSILON &&
    Math.abs(gapLeft - gapRight) <= EPSILON
  ) {
    gap = (gapLeft + gapRight) / 2;
    includeLeft = true;
    includeRight = true;
  } else if (
    gapLeft !== null &&
    gapPrevChain !== null &&
    gapLeft > EPSILON &&
    Math.abs(gapLeft - gapPrevChain) <= EPSILON
  ) {
    gap = (gapLeft + gapPrevChain) / 2;
    includeLeft = true;
    if (gapRight !== null && Math.abs(gapRight - gap) <= EPSILON) includeRight = true;
  } else if (
    gapRight !== null &&
    gapNextChain !== null &&
    gapRight > EPSILON &&
    Math.abs(gapRight - gapNextChain) <= EPSILON
  ) {
    gap = (gapRight + gapNextChain) / 2;
    includeRight = true;
    if (gapLeft !== null && Math.abs(gapLeft - gap) <= EPSILON) includeLeft = true;
  }

  if (gap === null || gap <= EPSILON) return [];

  const leftSegments: SpacingSegment[] = [];
  if (includeLeft && prev) {
    leftSegments.push({
      axis,
      from: prev.end,
      to: boxStart,
      at: segmentAt(perpCenter, prev.pStart, prev.pEnd, perpStart, perpEnd),
    });
    for (let i = 0; i + 1 < before.length; i++) {
      const curr = before[i]!;
      const older = before[i + 1]!;
      if (Math.abs(curr.start - older.end - gap) > EPSILON) break;
      leftSegments.push({
        axis,
        from: older.end,
        to: curr.start,
        at: segmentAt(perpCenter, older.pStart, older.pEnd, curr.pStart, curr.pEnd),
      });
    }
    leftSegments.reverse();
  }

  const rightSegments: SpacingSegment[] = [];
  if (includeRight && next) {
    rightSegments.push({
      axis,
      from: boxEnd,
      to: next.start,
      at: segmentAt(perpCenter, perpStart, perpEnd, next.pStart, next.pEnd),
    });
    for (let i = 0; i + 1 < after.length; i++) {
      const curr = after[i]!;
      const farther = after[i + 1]!;
      if (Math.abs(farther.start - curr.end - gap) > EPSILON) break;
      rightSegments.push({
        axis,
        from: curr.end,
        to: farther.start,
        at: segmentAt(perpCenter, curr.pStart, curr.pEnd, farther.pStart, farther.pEnd),
      });
    }
  }

  return [...leftSegments, ...rightSegments];
}

function chooseAxisShift(
  align: { shift: number; position: number; edgeDistance: number } | null,
  space: { shift: number; edgeDistance: number } | null,
): number {
  if (align && space) {
    if (align.edgeDistance > nearestTierCutoff(space.edgeDistance)) return space.shift;
    if (space.edgeDistance > nearestTierCutoff(align.edgeDistance)) return align.shift;
    return Math.abs(align.shift) <= Math.abs(space.shift) + 0.5 ? align.shift : space.shift;
  }
  return align?.shift ?? space?.shift ?? 0;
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

  const alignX = input.pinned?.x ? null : alignAxis(box, targets, "x", threshold);
  const spaceX = input.pinned?.x ? null : spacingAxis(box, targets, "x", threshold);
  const dx = input.pinned?.x ? 0 : chooseAxisShift(alignX, spaceX);

  const alignY = input.pinned?.y ? null : alignAxis(box, targets, "y", threshold);
  const spaceY = input.pinned?.y ? null : spacingAxis(box, targets, "y", threshold);
  const dy = input.pinned?.y ? 0 : chooseAxisShift(alignY, spaceY);

  const snapped: Rect = { x: box.x + dx, y: box.y + dy, w: box.w, h: box.h };
  const lines: GuideLine[] = [];
  const spacings: SpacingSegment[] = [];

  if (!input.pinned?.x) {
    const hitX = alignAxis(snapped, targets, "x", EPSILON);
    if (hitX) {
      const line = alignmentLine(snapped, targets, "x", hitX.position);
      if (line) lines.push(line);
    }
    spacings.push(...collectSpacingSegments(snapped, targets, "x"));
  }

  if (!input.pinned?.y) {
    const hitY = alignAxis(snapped, targets, "y", EPSILON);
    if (hitY) {
      const line = alignmentLine(snapped, targets, "y", hitY.position);
      if (line) lines.push(line);
    }
    spacings.push(...collectSpacingSegments(snapped, targets, "y"));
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

// Drag math for moving a selection: shared by the pointer gesture, pure so it is unit-testable.

import { snap, type Vec2 } from "@shared/canvas";
import { GRID_SIZE } from "@shared/constants";
import type { Id } from "@shared/types";

export interface DragOrigin {
  id: Id;
  x: number;
  y: number;
}

export interface DragOffset {
  id: Id;
  x: number;
  y: number;
  dx: number;
  dy: number;
}

/**
 * Offsets for every dragged element from the gesture start. The delta is snapped once and applied to
 * the whole selection, so multi-element layouts are preserved while dragging; `noSnap` (Alt) keeps
 * the raw delta.
 */
export function dragOffsets(
  origin: readonly DragOrigin[],
  startWorld: Vec2,
  world: Vec2,
  noSnap: boolean,
): DragOffset[] {
  const rawDx = world.x - startWorld.x;
  const rawDy = world.y - startWorld.y;
  const dx = noSnap ? rawDx : snap(rawDx, GRID_SIZE);
  const dy = noSnap ? rawDy : snap(rawDy, GRID_SIZE);
  return origin.map((item) => ({ id: item.id, x: item.x + dx, y: item.y + dy, dx, dy }));
}

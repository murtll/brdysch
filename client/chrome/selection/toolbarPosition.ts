import { worldToScreen, type Rect, type Viewport } from "@shared/canvas";
import type { Element } from "@shared/types";

export interface ToolbarSize {
  w: number;
  h: number;
}

export interface ToolbarPlacement {
  left: number;
  top: number;
  placement: "above" | "below";
}

export interface PlaceToolbarOptions {
  worldRect: Rect;
  viewport: Viewport;
  surfaceSize: { w: number; h: number };
  toolbarSize: ToolbarSize;
  /** Screen pixels between the selection top edge and toolbar bottom edge. */
  gapAbove?: number;
  /** Screen pixels between the selection bottom edge and toolbar top edge when flipped below. */
  gapBelow?: number;
  /** Minimum margin from the canvas surface edges in screen pixels. */
  margin?: number;
}

export function selectionWorldBounds(elements: readonly Pick<Element, "x" | "y" | "w" | "h">[]): Rect | null {
  if (elements.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of elements) {
    minX = Math.min(minX, el.x);
    minY = Math.min(minY, el.y);
    maxX = Math.max(maxX, el.x + el.w);
    maxY = Math.max(maxY, el.y + el.h);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/**
 * Places a fixed-screen-size floating toolbar centred above the selected element(s),
 * flipping below if there is not enough room above, and clamping within the canvas surface.
 */
export function placeSelectionToolbar({
  worldRect,
  viewport,
  surfaceSize,
  toolbarSize,
  gapAbove = 14,
  gapBelow = 14,
  margin = 10,
}: PlaceToolbarOptions): ToolbarPlacement {
  const origin = worldToScreen(viewport, worldRect.x, worldRect.y);
  const screenW = worldRect.w * viewport.k;
  const screenH = worldRect.h * viewport.k;
  const centerX = origin.x + screenW / 2;

  const maxLeft = Math.max(margin, surfaceSize.w - toolbarSize.w - margin);
  const left = Math.round(Math.max(margin, Math.min(maxLeft, centerX - toolbarSize.w / 2)));

  const aboveTop = origin.y - toolbarSize.h - gapAbove;
  const belowTop = origin.y + screenH + gapBelow;
  const maxTop = Math.max(margin, surfaceSize.h - toolbarSize.h - margin);

  let placement: "above" | "below" = "above";
  let top = aboveTop;

  if (aboveTop < margin) {
    // Flip below when above clips, provided below has more room or fits inside the surface.
    if (belowTop <= maxTop || surfaceSize.h - (origin.y + screenH) > origin.y) {
      placement = "below";
      top = belowTop;
    }
  }

  top = Math.round(Math.max(margin, Math.min(maxTop, top)));
  return { left, top, placement };
}

export interface PopoverRect {
  left: number;
  top: number;
  maxHeight: number;
}

/** Places a portal submenu popover below (or above if needed) its trigger rect, clamped to the window. */
export function placePopover(
  anchor: Pick<DOMRect, "left" | "right" | "top" | "bottom">,
  popoverSize: { w: number; h: number },
  viewport: { w: number; h: number },
  gap = 6,
  margin = 8,
): PopoverRect {
  const maxLeft = Math.max(margin, viewport.w - popoverSize.w - margin);
  const left = Math.round(Math.max(margin, Math.min(maxLeft, anchor.left)));

  const spaceBelow = viewport.h - anchor.bottom - gap - margin;
  const spaceAbove = anchor.top - gap - margin;
  const placeBelow = popoverSize.h <= spaceBelow || spaceBelow >= spaceAbove;

  const rawTop = placeBelow ? anchor.bottom + gap : anchor.top - gap - popoverSize.h;
  const maxTop = Math.max(margin, viewport.h - popoverSize.h - margin);
  const top = Math.round(Math.max(margin, Math.min(maxTop, rawTop)));
  const maxHeight = Math.max(120, placeBelow ? spaceBelow : spaceAbove);

  return { left, top, maxHeight };
}

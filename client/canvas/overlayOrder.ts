// Paints selection frames in the same z-order as the elements themselves, so an element stacked above
// a selected one covers its frame instead of the frame bleeding over it. Pure, no DOM.

import type { Element, Id } from "@shared/types";

export type StackEntry<T extends Element = Element> =
  | { kind: "element"; element: T }
  | { kind: "frame"; element: T };

/**
 * Interleaves sorted elements (ascending z, the order the canvas DOM paints them) with one frame per
 * selected id. A frame sits right after its own element, so anything painted later covers it.
 */
export function stackWithOverlays<T extends Element>(
  sorted: readonly T[],
  selectedIds: readonly Id[],
): StackEntry<T>[] {
  const selected = new Set(selectedIds);
  const entries: StackEntry<T>[] = [];
  for (const element of sorted) {
    entries.push({ kind: "element", element });
    if (selected.has(element.id)) entries.push({ kind: "frame", element });
  }
  return entries;
}

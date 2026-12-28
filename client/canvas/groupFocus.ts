// Double-click decision for a group member: the first double-click isolates it (move mode), and
// only a second double-click on the already focused element starts text editing. Pure, no DOM.

import type { Element, Id } from "@shared/types";

export type DoubleClickAction = "focus" | "edit" | "none";

export function doubleClickAction(
  element: Pick<Element, "id" | "kind" | "groupId">,
  focusedId: Id | null,
): DoubleClickAction {
  const focusable =
    element.kind === "sticky" || element.kind === "text" || element.kind === "shape" || element.kind === "table" || element.kind === "image";
  // A grouped member that is not the focused one takes the first double-click as focus only.
  if (element.groupId !== undefined && focusedId !== element.id) return "focus";
  return focusable ? "edit" : "none";
}

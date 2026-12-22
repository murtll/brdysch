// Element grouping: members share a `groupId`. Pure helpers, no DOM, no stores.

import type { Rect } from "./canvas";
import type { Element, Id } from "./types";

export type GroupedElement = Pick<Element, "id" | "x" | "y" | "w" | "h" | "groupId">;

export function isGrouped(element: Pick<Element, "groupId">): boolean {
  return element.groupId !== undefined;
}

/** All elements that share `groupId`, in iteration order. */
export function groupMembers<T extends Pick<Element, "groupId">>(elements: Iterable<T>, groupId: Id): T[] {
  const members: T[] = [];
  for (const element of elements) if (element.groupId === groupId) members.push(element);
  return members;
}

/** Adds every group sibling of the requested ids; `include` filters which elements can join. */
export function expandSelection<T extends Pick<Element, "id" | "groupId">>(
  elements: Iterable<T>,
  ids: readonly Id[],
  include: (element: T) => boolean = () => true,
): Id[] {
  const byId = new Map<Id, T>();
  for (const element of elements) byId.set(element.id, element);
  const result: Id[] = [];
  const wanted = new Set<Id>();
  const groupIds = new Set<Id>();
  for (const id of ids) {
    if (wanted.has(id)) continue;
    const element = byId.get(id);
    if (element === undefined) continue;
    if (!include(element)) continue;
    wanted.add(id);
    result.push(id);
    if (element.groupId !== undefined) groupIds.add(element.groupId);
  }
  if (groupIds.size === 0) return result;
  for (const element of byId.values()) {
    if (element.groupId === undefined || !groupIds.has(element.groupId)) continue;
    if (wanted.has(element.id) || !include(element)) continue;
    wanted.add(element.id);
    result.push(element.id);
  }
  return result;
}

/** The single group id shared by every element in the selection, or null when it is not one group. */
export function selectionGroupId(selected: readonly Pick<Element, "groupId">[]): Id | null {
  if (selected.length === 0) return null;
  const first = selected[0]?.groupId;
  if (first === undefined) return null;
  return selected.every((element) => element.groupId === first) ? first : null;
}

/** Stroke width of a locked-group silhouette; line elements overhang their box by half of it. */
export const SILHOUETTE_STROKE = 6;

/** Ink bounds of one silhouette: arrow/freehand strokes extend past their geometry box by half the stroke. */
export function silhouetteBounds(element: Pick<Element, "kind" | "x" | "y" | "w" | "h">): Rect {
  const pad = element.kind === "arrow" || element.kind === "freehand" ? SILHOUETTE_STROKE / 2 : 0;
  if (pad === 0) return { x: element.x, y: element.y, w: element.w, h: element.h };
  return { x: element.x - pad, y: element.y - pad, w: element.w + pad * 2, h: element.h + pad * 2 };
}

/** Axis-aligned bounds of a set of elements, null for an empty set. */
export function elementsBounds(elements: readonly Pick<Element, "x" | "y" | "w" | "h">[]): Rect | null {
  if (elements.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const element of elements) {
    minX = Math.min(minX, element.x);
    minY = Math.min(minY, element.y);
    maxX = Math.max(maxX, element.x + element.w);
    maxY = Math.max(maxY, element.y + element.h);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

export interface ElementGroup<T extends Pick<Element, "groupId"> = Element> {
  groupId: Id;
  members: T[];
}

/** Groups on the board (any groupId with at least one live member). */
export function collectGroups<T extends Pick<Element, "groupId">>(elements: Iterable<T>): ElementGroup<T>[] {
  const byGroup = new Map<Id, T[]>();
  for (const element of elements) {
    if (element.groupId === undefined) continue;
    const members = byGroup.get(element.groupId);
    if (members) members.push(element);
    else byGroup.set(element.groupId, [element]);
  }
  return [...byGroup].map(([groupId, members]) => ({ groupId, members }));
}

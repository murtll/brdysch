// Element grouping: members share a `groupId`. Pure helpers, no DOM, no stores.

import type { Element, Id } from "./types";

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

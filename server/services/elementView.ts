// What a given role is allowed to receive for an element. Students must not see locked fragments
// or fill-the-gaps answers before the reveal; the server strips both before the payload leaves the process.

import { isElementLocked } from "../../shared/elements";
import { can } from "../../shared/permissions";
import type { Element, Role } from "../../shared/types";
import { fillGapsPrompt, isWidgetKind, normalizeWidgetData } from "../../shared/widgets";

/** Widgets no longer have disabled "idle"/"finished" phases: legacy rows are normalized on read. */
export function normalizeWidgetPhase(element: Element): Element {
  if (!isWidgetKind(element.kind)) return element;
  const normalized = normalizeWidgetData(element.kind, element.data as never);
  if (normalized === element.data) return element;
  return { ...element, data: normalized } as unknown as Element;
}

export function redactElementForRole(element: Element, role: Role | null): Element {
  const normalized = normalizeWidgetPhase(element);
  if (isElementLocked(normalized) && !can(role, "element:lock")) {
    return { ...normalized, data: { locked: true } } as unknown as Element;
  }
  if (
    normalized.kind === "fill-gaps" &&
    !can(role, "widget:control") &&
    normalized.data.phase !== "revealed"
  ) {
    return {
      ...normalized,
      data: { ...normalized.data, template: fillGapsPrompt(normalized.data.template) },
    } as unknown as Element;
  }
  return normalized;
}

export function redactElementsForRole(elements: Element[], role: Role | null): Element[] {
  return elements.map((element) => redactElementForRole(element, role));
}

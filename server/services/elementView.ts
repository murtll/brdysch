// What a given role is allowed to receive for an element. Students must not see locked fragments
// or cloze answers before the reveal; the server strips both before the payload leaves the process.

import { isElementLocked } from "../../shared/elements";
import { can } from "../../shared/permissions";
import type { Element, Role } from "../../shared/types";
import { clozePrompt, isWidgetKind } from "../../shared/widgets";

/** Widgets no longer have a disabled "idle" state: legacy rows are served as running. */
export function normalizeWidgetPhase(element: Element): Element {
  if (!isWidgetKind(element.kind)) return element;
  if ((element.data as { phase?: unknown }).phase !== "idle") return element;
  return { ...element, data: { ...element.data, phase: "running" } } as unknown as Element;
}

export function redactElementForRole(element: Element, role: Role | null): Element {
  const normalized = normalizeWidgetPhase(element);
  if (isElementLocked(normalized) && !can(role, "element:lock")) {
    return { ...normalized, data: { locked: true } } as unknown as Element;
  }
  if (
    normalized.kind === "cloze" &&
    !can(role, "widget:control") &&
    normalized.data.phase !== "revealed" &&
    normalized.data.phase !== "finished"
  ) {
    return {
      ...normalized,
      data: { ...normalized.data, template: clozePrompt(normalized.data.template) },
    } as unknown as Element;
  }
  return normalized;
}

export function redactElementsForRole(elements: Element[], role: Role | null): Element[] {
  return elements.map((element) => redactElementForRole(element, role));
}

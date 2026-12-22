// What a given role is allowed to receive for an element. Students must not see locked fragments
// or fill-the-gaps answers; the server strips both before the payload leaves the process.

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

/**
 * A locked stub keeps only what a student may see: the lock flag plus the geometry hints needed to
 * draw the silhouette (shape kind/radius, arrow/freehand points). Text and answers never leave.
 */
function lockedStub(element: Element): Record<string, unknown> {
  const data = element.data as Record<string, unknown>;
  if (element.kind === "shape") {
    const shape = data["shape"];
    const radius = data["radius"];
    return {
      locked: true,
      ...(typeof shape === "string" ? { shape } : {}),
      ...(typeof radius === "number" ? { radius } : {}),
    };
  }
  if (element.kind === "arrow" || element.kind === "freehand") {
    const points = Array.isArray(data["points"]) ? data["points"] : [];
    return { locked: true, points: points.filter((n): n is number => typeof n === "number" && Number.isFinite(n)) };
  }
  return { locked: true };
}

export function redactElementForRole(element: Element, role: Role | null): Element {
  const normalized = normalizeWidgetPhase(element);
  if (isElementLocked(normalized) && !can(role, "element:lock")) {
    return { ...normalized, data: lockedStub(normalized) } as unknown as Element;
  }
  if (normalized.kind === "fill-gaps" && !can(role, "widget:control")) {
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

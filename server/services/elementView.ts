// What a given role is allowed to receive for an element. Students must not see locked fragments
// or fill-the-gaps answers; the server strips both before the payload leaves the process.

import { isElementLocked } from "../../shared/elements";
import { can } from "../../shared/permissions";
import type { Element, FillGapsCheck, Role } from "../../shared/types";
import {
  fillGapsMaxAttempts,
  fillGapsPrompt,
  isFillGapsBlankLocked,
  isWidgetKind,
  normalizeWidgetData,
} from "../../shared/widgets";

/** Widgets no longer have disabled "idle"/"finished" phases: legacy rows are normalized on read. */
export function normalizeWidgetPhase(element: Element): Element {
  if (!isWidgetKind(element.kind)) return element;
  const normalized = normalizeWidgetData(element.kind, element.data as never);
  if (normalized === element.data) return element;
  return { ...element, data: normalized } as unknown as Element;
}

/** Drops the answer key from blanks that can still be retried; done blanks keep it for the hint. */
function redactFillGapsChecks(element: Element): Element {
  if (element.kind !== "fill-gaps") return element;
  const checks = element.data.checks;
  if (checks === undefined) return element;
  const maxAttempts = fillGapsMaxAttempts(element.data);
  let redacted: Record<string, FillGapsCheck> | null = null;
  for (const [id, check] of Object.entries(checks)) {
    if (check.answer === undefined || isFillGapsBlankLocked(check, maxAttempts)) continue;
    redacted ??= { ...checks };
    const { answer: _answer, ...rest } = check;
    redacted[id] = rest;
  }
  if (redacted === null) return element;
  return { ...element, data: { ...element.data, checks: redacted } };
}

export function redactElementForRole(element: Element, role: Role | null): Element {
  const normalized = normalizeWidgetPhase(element);
  if (isElementLocked(normalized) && !can(role, "element:lock")) {
    return { ...normalized, data: { locked: true } } as unknown as Element;
  }
  if (normalized.kind === "fill-gaps" && !can(role, "widget:control")) {
    return redactFillGapsChecks({
      ...normalized,
      data: { ...normalized.data, template: fillGapsPrompt(normalized.data.template) },
    } as unknown as Element);
  }
  return normalized;
}

export function redactElementsForRole(elements: Element[], role: Role | null): Element[] {
  return elements.map((element) => redactElementForRole(element, role));
}

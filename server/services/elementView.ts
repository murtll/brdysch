// What a given role is allowed to receive for an element. Students must not see locked fragments
// or cloze answers before the reveal; the server strips both before the payload leaves the process.

import { isElementLocked } from "../../shared/elements";
import { can } from "../../shared/permissions";
import type { Element, Role } from "../../shared/types";
import { clozePrompt } from "../../shared/widgets";

export function redactElementForRole(element: Element, role: Role | null): Element {
  if (isElementLocked(element) && !can(role, "element:lock")) {
    return { ...element, data: { locked: true } } as unknown as Element;
  }
  if (
    element.kind === "cloze" &&
    !can(role, "widget:control") &&
    element.data.phase !== "revealed" &&
    element.data.phase !== "finished"
  ) {
    return { ...element, data: { ...element.data, template: clozePrompt(element.data.template) } } as unknown as Element;
  }
  return element;
}

export function redactElementsForRole(elements: Element[], role: Role | null): Element[] {
  return elements.map((element) => redactElementForRole(element, role));
}

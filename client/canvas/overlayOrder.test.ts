import { describe, expect, it } from "vitest";
import { createElement } from "@shared/elements";
import type { Element } from "@shared/types";
import { stackWithOverlays } from "./overlayOrder";

function sticky(id: string, z: number): Element {
  return createElement("sticky", { id, boardId: "b", createdBy: "u", x: 0, y: 0, z });
}

describe("stackWithOverlays", () => {
  const low = sticky("low", 1);
  const mid = sticky("mid", 2);
  const high = sticky("high", 3);
  const sorted = [low, mid, high];

  it("emits the frame right after its own element, before anything stacked above it", () => {
    const entries = stackWithOverlays(sorted, [low.id]);
    expect(entries.map((entry) => `${entry.kind}:${entry.element.id}`)).toEqual([
      "element:low",
      "frame:low",
      "element:mid",
      "element:high",
    ]);
  });

  it("puts an element above a selected one after its frame, so it overlaps the frame", () => {
    const entries = stackWithOverlays(sorted, [mid.id]);
    const order = entries.map((entry) => `${entry.kind}:${entry.element.id}`);
    expect(order.indexOf("frame:mid")).toBeLessThan(order.indexOf("element:high"));
    expect(order).toEqual(["element:low", "element:mid", "frame:mid", "element:high"]);
  });

  it("keeps underlying elements underneath a selected frame", () => {
    const entries = stackWithOverlays(sorted, [high.id]);
    const order = entries.map((entry) => `${entry.kind}:${entry.element.id}`);
    expect(order.indexOf("element:low")).toBeLessThan(order.indexOf("frame:high"));
  });

  it("emits one frame per selected element for a multi-selection", () => {
    expect(stackWithOverlays(sorted, [low.id, high.id]).map((entry) => `${entry.kind}:${entry.element.id}`)).toEqual([
      "element:low",
      "frame:low",
      "element:mid",
      "element:high",
      "frame:high",
    ]);
  });

  it("returns plain elements when nothing is selected", () => {
    expect(stackWithOverlays(sorted, []).map((entry) => entry.kind)).toEqual(["element", "element", "element"]);
  });
});

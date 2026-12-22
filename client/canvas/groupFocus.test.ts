import { describe, expect, it } from "vitest";
import { doubleClickAction } from "./groupFocus";

const member = { id: "a", kind: "sticky" as const, groupId: "g1" };
const loose = { id: "b", kind: "sticky" as const, groupId: undefined };
const shape = { id: "c", kind: "shape" as const, groupId: "g1" };

describe("doubleClickAction", () => {
  it("first double-click on a grouped sticky/text only focuses it", () => {
    expect(doubleClickAction(member, null)).toBe("focus");
    expect(doubleClickAction(member, "other")).toBe("focus");
  });

  it("a second double-click on the focused member starts text editing", () => {
    expect(doubleClickAction(member, "a")).toBe("edit");
  });

  it("non-text grouped members only ever get focus", () => {
    expect(doubleClickAction(shape, null)).toBe("focus");
    expect(doubleClickAction(shape, "c")).toBe("none");
  });

  it("ungrouped sticky/text edits on the first double-click", () => {
    expect(doubleClickAction(loose, null)).toBe("edit");
  });
});

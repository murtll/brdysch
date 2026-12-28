import { describe, expect, it } from "vitest";
import { doubleClickAction } from "./groupFocus";

const member = { id: "a", kind: "sticky" as const, groupId: "g1" };
const loose = { id: "b", kind: "sticky" as const, groupId: undefined };
const shape = { id: "c", kind: "shape" as const, groupId: "g1" };
const image = { id: "d", kind: "image" as const, groupId: "g1" };
const table = { id: "t", kind: "table" as const, groupId: "g1" };
const audio = { id: "e", kind: "audio" as const, groupId: "g1" };

describe("doubleClickAction", () => {
  it("first double-click on a grouped editable element only focuses it", () => {
    expect(doubleClickAction(member, null)).toBe("focus");
    expect(doubleClickAction(member, "other")).toBe("focus");
    expect(doubleClickAction(shape, null)).toBe("focus");
    expect(doubleClickAction(image, null)).toBe("focus");
    expect(doubleClickAction(table, null)).toBe("focus");
  });

  it("a second double-click on the focused sticky/text/shape/image starts editing or cropping", () => {
    expect(doubleClickAction(member, "a")).toBe("edit");
    expect(doubleClickAction(shape, "c")).toBe("edit");
    expect(doubleClickAction(image, "d")).toBe("edit");
    expect(doubleClickAction(table, "t")).toBe("edit");
  });

  it("non-editable grouped members only ever get focus", () => {
    expect(doubleClickAction(audio, null)).toBe("focus");
    expect(doubleClickAction(audio, "e")).toBe("none");
  });

  it("ungrouped sticky/text/shape/image edits on the first double-click", () => {
    expect(doubleClickAction(loose, null)).toBe("edit");
    expect(doubleClickAction({ id: "s", kind: "shape" as const, groupId: undefined }, null)).toBe("edit");
    expect(doubleClickAction({ id: "i", kind: "image" as const, groupId: undefined }, null)).toBe("edit");
  });
});

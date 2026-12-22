import { describe, expect, it } from "vitest";
import { expandSelection, selectionGroupId } from "./groups";

const el = (id: string, groupId?: string) => ({ id, groupId });

describe("expandSelection", () => {
  const elements = [el("a", "g1"), el("b", "g1"), el("c"), el("d", "g2")];

  it("adds every sibling of a grouped id and leaves ungrouped ids untouched", () => {
    expect(expandSelection(elements, ["a"])).toEqual(["a", "b"]);
    expect(expandSelection(elements, ["c"])).toEqual(["c"]);
    expect(expandSelection(elements, ["a", "c"])).toEqual(["a", "c", "b"]);
  });

  it("deduplicates and drops ids that are not on the board", () => {
    expect(expandSelection(elements, ["b", "a", "b", "missing"])).toEqual(["b", "a"]);
  });

  it("honours the include filter for siblings (locked-for-student members stay out)", () => {
    const filtered = expandSelection(elements, ["a"], (element) => element.id !== "b");
    expect(filtered).toEqual(["a"]);
    expect(expandSelection(elements, ["a"], () => false)).toEqual([]);
  });
});

describe("selectionGroupId", () => {
  it("returns the shared group id only when the whole selection is one group", () => {
    expect(selectionGroupId([el("a", "g1"), el("b", "g1")])).toBe("g1");
    expect(selectionGroupId([el("a", "g1"), el("c")])).toBeNull();
    expect(selectionGroupId([el("c")])).toBeNull();
    expect(selectionGroupId([el("a", "g1"), el("d", "g2")])).toBeNull();
    expect(selectionGroupId([])).toBeNull();
  });
});

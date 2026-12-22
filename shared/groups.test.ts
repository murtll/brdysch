import { describe, expect, it } from "vitest";
import { collectGroups, elementsBounds, expandSelection, selectionGroupId } from "./groups";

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

describe("collectGroups / elementsBounds", () => {
  it("groups members by id and skips ungrouped elements", () => {
    const groups = collectGroups([el("a", "g1"), el("c"), el("b", "g1")]);
    expect(groups.map((group) => [group.groupId, group.members.map((member) => member.id)])).toEqual([
      ["g1", ["a", "b"]],
    ]);
  });

  it("computes the bounding box across members", () => {
    const bounds = elementsBounds([
      { x: 10, y: 20, w: 50, h: 40 },
      { x: 100, y: 0, w: 30, h: 10 },
    ]);
    expect(bounds).toEqual({ x: 10, y: 0, w: 120, h: 60 });
    expect(elementsBounds([])).toBeNull();
  });
});

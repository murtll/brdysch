import { beforeEach, describe, expect, it } from "vitest";
import { PRESENCE_COLORS } from "../../shared/constants";
import { PresenceRegistry } from "./presence";

const BOARD = "board-1";
const OTHER_BOARD = "board-2";

describe("PresenceRegistry", () => {
  let registry: PresenceRegistry;

  beforeEach(() => {
    registry = new PresenceRegistry();
  });

  it("adds a connection with a stable presence colour", () => {
    const entry = registry.add({ connectionId: "c1", userId: "user-a", boardId: BOARD, name: "Alex" });
    expect(entry).toMatchObject({
      connectionId: "c1",
      userId: "user-a",
      name: "Alex",
      x: null,
      y: null,
      elementIds: [],
    });
    expect(PRESENCE_COLORS).toContain(entry.color);
    expect(registry.get("c1")?.color).toBe(entry.color);
  });

  it("removes by connectionId", () => {
    registry.add({ connectionId: "c1", userId: "user-a", boardId: BOARD, name: "Alex" });
    registry.add({ connectionId: "c2", userId: "user-b", boardId: BOARD, name: "Mia" });
    registry.remove("c1");
    expect(registry.get("c1")).toBeUndefined();
    expect(registry.list().map((entry) => entry.connectionId)).toEqual(["c2"]);
  });

  it("lists two connections of one user separately", () => {
    registry.add({ connectionId: "tab-1", userId: "user-a", boardId: BOARD, name: "Alex" });
    registry.add({ connectionId: "tab-2", userId: "user-a", boardId: BOARD, name: "Alex" });
    registry.add({ connectionId: "tab-3", userId: "user-b", boardId: BOARD, name: "Mia" });

    expect(registry.size).toBe(3);
    expect(registry.forUserId("user-a").map((entry) => entry.connectionId)).toEqual(["tab-1", "tab-2"]);
    expect(registry.forUserId("user-b").map((entry) => entry.connectionId)).toEqual(["tab-3"]);
    expect(registry.forUserId("user-c")).toEqual([]);
  });

  it("overwrites the cursor of a connection", () => {
    registry.add({ connectionId: "c1", userId: "user-a", boardId: BOARD, name: "Alex" });
    registry.updateCursor("c1", 10, 20);
    expect(registry.get("c1")).toMatchObject({ x: 10, y: 20 });
    registry.updateCursor("c1", -4.5, 800);
    expect(registry.get("c1")).toMatchObject({ x: -4.5, y: 800 });
    expect(registry.size).toBe(1);
  });

  it("replaces the selection of a connection", () => {
    registry.add({ connectionId: "c1", userId: "user-a", boardId: BOARD, name: "Alex" });
    registry.updateSelection("c1", ["el-1", "el-2"]);
    expect(registry.get("c1")?.elementIds).toEqual(["el-1", "el-2"]);
    registry.updateSelection("c1", ["el-3"]);
    expect(registry.get("c1")?.elementIds).toEqual(["el-3"]);
  });

  it("ignores cursor and selection updates for unknown connections", () => {
    expect(() => registry.updateCursor("missing", 1, 2)).not.toThrow();
    expect(() => registry.updateSelection("missing", ["el-1"])).not.toThrow();
    expect(registry.size).toBe(0);
  });

  it("keeps removed connections out of list and forUserId", () => {
    registry.add({ connectionId: "c1", userId: "user-a", boardId: BOARD, name: "Alex" });
    registry.add({ connectionId: "c2", userId: "user-a", boardId: BOARD, name: "Alex" });
    registry.remove("c1");

    expect(registry.list().map((entry) => entry.connectionId)).toEqual(["c2"]);
    expect(registry.forUserId("user-a").map((entry) => entry.connectionId)).toEqual(["c2"]);
    expect(registry.size).toBe(1);
  });

  it("scopes list and forUserId by board", () => {
    registry.add({ connectionId: "c1", userId: "user-a", boardId: BOARD, name: "Alex" });
    registry.add({ connectionId: "c2", userId: "user-a", boardId: OTHER_BOARD, name: "Alex" });

    expect(registry.list(BOARD).map((entry) => entry.connectionId)).toEqual(["c1"]);
    expect(registry.list(OTHER_BOARD).map((entry) => entry.connectionId)).toEqual(["c2"]);
    expect(registry.forUserId("user-a", BOARD).map((entry) => entry.connectionId)).toEqual(["c1"]);
  });

  it("re-adding a connection id replaces the entry", () => {
    registry.add({ connectionId: "c1", userId: "user-a", boardId: BOARD, name: "Alex" });
    registry.updateCursor("c1", 5, 5);
    registry.add({ connectionId: "c1", userId: "user-a", boardId: OTHER_BOARD, name: "Alex" });
    expect(registry.size).toBe(1);
    expect(registry.get("c1")).toMatchObject({ boardId: OTHER_BOARD, x: null, y: null });
  });

  it("clears every connection", () => {
    registry.add({ connectionId: "c1", userId: "user-a", boardId: BOARD, name: "Alex" });
    registry.clear();
    expect(registry.list()).toEqual([]);
    expect(registry.size).toBe(0);
  });
});

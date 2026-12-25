// Runs against a reachable Redis only (REDIS_URL set); the default test run has none.
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const REDIS_URL = process.env["REDIS_URL"]?.trim() ?? "";

describe.skipIf(REDIS_URL === "")("RedisPresenceRegistry", () => {
  type Registry = import("./presence").RedisPresenceRegistry;
  let a: Registry;
  let b: Registry;
  let closeRedis: typeof import("../lib/redis").closeRedis;
  const BOARD = `board-shared-${Math.random().toString(36).slice(2, 8)}`;

  beforeAll(async () => {
    // Imported after the env check: config reads REDIS_URL on import and tests normally run without it.
    const presence = await import("./presence");
    ({ closeRedis } = await import("../lib/redis"));
    a = new presence.RedisPresenceRegistry({ nodeId: "node-a", heartbeatMs: 60_000 });
    b = new presence.RedisPresenceRegistry({ nodeId: "node-b", heartbeatMs: 60_000 });
  });

  afterAll(async () => {
    await a.close();
    await b.close();
    await closeRedis();
  });

  it("lists connections added on another replica", async () => {
    await a.add({ connectionId: "conn-a", userId: "user-a", boardId: BOARD, name: "Alex" });
    await b.add({ connectionId: "conn-b", userId: "user-b", boardId: BOARD, name: "Mia" });

    expect((await a.list(BOARD)).map((entry) => entry.connectionId).sort()).toEqual(["conn-a", "conn-b"]);
    expect((await b.list(BOARD)).map((entry) => entry.connectionId).sort()).toEqual(["conn-a", "conn-b"]);
    // forUserId is board-scoped and spans replicas too.
    expect((await b.forUserId("user-a", BOARD)).map((entry) => entry.connectionId)).toEqual(["conn-a"]);
  });

  it("removes a connection on its owner node from the shared directory", async () => {
    // Connections are removed by the node that accepted them (disconnect/leave); the peer then stops listing them.
    await a.remove("conn-a");
    expect((await b.list(BOARD)).map((entry) => entry.connectionId)).toEqual(["conn-b"]);
  });

  it("keeps cursors and selections local (they are relayed, not listed)", async () => {
    await a.add({ connectionId: "conn-c", userId: "user-a", boardId: BOARD, name: "Alex" });
    a.updateCursor("conn-c", 5, 5);
    a.updateSelection("conn-c", ["el-1"]);
    // Own node sees the live cursor; the peer only gets the directory entry from Redis.
    expect(await a.get("conn-c")).toMatchObject({ x: 5, y: 5, elementIds: ["el-1"] });
    const seen = (await b.list(BOARD)).find((entry) => entry.connectionId === "conn-c");
    expect(seen).toMatchObject({ x: null, y: null, elementIds: [] });
  });

  it("drops a node's entries when it clears on shutdown", async () => {
    await a.clear();
    expect((await b.list(BOARD)).map((entry) => entry.connectionId)).toEqual(["conn-b"]);
  });
});

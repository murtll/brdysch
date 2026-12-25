import { describe, expect, it } from "vitest";
import {
  createFallbackRateLimiter,
  createRateLimiter,
  createRedisRateLimiter,
  type RateLimiter,
} from "./rateLimit";

const WINDOW = 60_000;

describe("createRateLimiter", () => {
  it("limits once the window holds `limit` failures and forgets them after it passes", async () => {
    const limiter = createRateLimiter({ limit: 3, windowMs: WINDOW });
    const key = "alice|1.2.3.4";
    expect(await limiter.isLimited(key, 0)).toBe(false);
    for (const at of [0, 10, 20]) await limiter.recordFailure(key, at);
    expect(await limiter.isLimited(key, 30)).toBe(true);
    // The first failure ages out at 60s, leaving two inside the window.
    expect(await limiter.isLimited(key, WINDOW)).toBe(false);
  });

  it("scopes counters by key", async () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: WINDOW });
    await limiter.recordFailure("alice", 0);
    expect(await limiter.isLimited("alice", 1)).toBe(true);
    expect(await limiter.isLimited("bob", 1)).toBe(false);
  });

  it("reset clears the failures", async () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: WINDOW });
    await limiter.recordFailure("alice", 0);
    await limiter.reset("alice");
    expect(await limiter.isLimited("alice", 1)).toBe(false);
  });
});

describe("createFallbackRateLimiter", () => {
  it("uses the remote limiter while it works", async () => {
    const remote = createRateLimiter({ limit: 1, windowMs: WINDOW });
    const limiter = createFallbackRateLimiter(() => remote, { limit: 1, windowMs: WINDOW });
    await limiter.recordFailure("alice", 0);
    expect(await limiter.isLimited("alice", 1)).toBe(true);
  });

  it("falls back to the local window when the remote limiter throws", async () => {
    const failing: RateLimiter = {
      async isLimited() {
        throw new Error("redis down");
      },
      async recordFailure() {
        throw new Error("redis down");
      },
      async reset() {
        throw new Error("redis down");
      },
    };
    const limiter = createFallbackRateLimiter(() => failing, { limit: 2, windowMs: WINDOW });
    await limiter.recordFailure("alice", 0);
    await limiter.recordFailure("alice", 1);
    // The local window still enforced the limit while Redis was unreachable.
    expect(await limiter.isLimited("alice", 2)).toBe(true);
  });

  it("uses the local window when no remote limiter is configured", async () => {
    const limiter = createFallbackRateLimiter(() => null, { limit: 1, windowMs: WINDOW });
    await limiter.recordFailure("alice", 0);
    expect(await limiter.isLimited("alice", 1)).toBe(true);
  });
});

// Runs against a reachable Redis only (REDIS_URL set); the default test run has none.
const REDIS_URL = process.env["REDIS_URL"]?.trim() ?? "";
describe.skipIf(REDIS_URL === "")("createRedisRateLimiter", () => {
  it("shares one failure window between replicas and resets it", async () => {
    const { default: Redis } = await import("ioredis");
    const a = new Redis(REDIS_URL, { lazyConnect: true });
    const b = new Redis(REDIS_URL, { lazyConnect: true });
    a.on("error", () => undefined);
    b.on("error", () => undefined);
    const prefix = `test-rate:${Math.random().toString(36).slice(2, 10)}`;
    try {
      const replicaA = createRedisRateLimiter(a, { limit: 2, windowMs: WINDOW }, prefix);
      const replicaB = createRedisRateLimiter(b, { limit: 2, windowMs: WINDOW }, prefix);
      await replicaA.recordFailure("alice", 100);
      expect(await replicaB.isLimited("alice", 200)).toBe(false);
      await replicaB.recordFailure("alice", 200);
      // Replica B sees the failure recorded by replica A.
      expect(await replicaB.isLimited("alice", 300)).toBe(true);
      expect(await replicaA.isLimited("alice", 300)).toBe(true);
      await replicaA.reset("alice");
      expect(await replicaB.isLimited("alice", 400)).toBe(false);
    } finally {
      await a.quit().catch(() => a.disconnect());
      await b.quit().catch(() => b.disconnect());
    }
  });
});

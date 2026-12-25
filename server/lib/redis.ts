// Shared Redis clients: the Socket.IO adapter (pub/sub), cross-node presence and the rate limiter.
// REDIS_URL empty = single-process mode with in-memory state; tests without Redis use that path.

import Redis from "ioredis";
import { config } from "./config";

let shared: Redis | null = null;
const clients = new Set<Redis>();

/** Namespaced key so shared Redis instances do not collide between environments and test runs. */
export function redisKey(...parts: string[]): string {
  return [config.redis.keyPrefix, ...parts].join(":");
}

function passwordOption(): { password?: string } {
  return config.redis.password === "" ? {} : { password: config.redis.password };
}

function attachLogging(client: Redis, label: string): Redis {
  let lastLogged = 0;
  client.on("error", (error) => {
    if (config.nodeEnv === "test") return;
    const now = Date.now();
    if (now - lastLogged < 10_000) return;
    lastLogged = now;
    console.error(`[redis] ${label} error: ${error.message}`);
  });
  clients.add(client);
  return client;
}

/**
 * Command client for presence and rate limits: fail fast so a Redis outage degrades to in-process
 * behaviour instead of hanging requests.
 */
export function getSharedRedis(): Redis | null {
  if (config.redis.url === "") return null;
  if (shared === null) {
    shared = attachLogging(
      new Redis(config.redis.url, {
        lazyConnect: true,
        // One retry keeps a Redis outage a fast rejection (callers degrade) while the initial
        // connect, which commands wait on, still happens once instead of failing the first request.
        maxRetriesPerRequest: 1,
        connectTimeout: 2_000,
        commandTimeout: 2_000,
        retryStrategy: (times) => Math.min(times * 200, 2_000),
        ...passwordOption(),
      }),
      "shared",
    );
    // Start connecting now so the first command waits on this attempt rather than a lazy one.
    void shared.connect().catch(() => undefined);
  }
  return shared;
}

/** Dedicated client for the Socket.IO adapter: commands wait for reconnection instead of rejecting. */
export function createRealtimeRedis(subscriber: boolean): Redis {
  return attachLogging(
    new Redis(config.redis.url, {
      lazyConnect: true,
      maxRetriesPerRequest: null,
      ...(subscriber ? {} : { enableReadyCheck: true }),
      ...passwordOption(),
    }),
    subscriber ? "subscriber" : "publisher",
  );
}

/** Closes every Redis connection this process opened (graceful shutdown and tests). */
export async function closeRedis(): Promise<void> {
  const open = [...clients];
  clients.clear();
  shared = null;
  await Promise.allSettled(
    open.map(async (client) => {
      if (client.status === "end") return;
      if (client.status === "ready") await client.quit();
      else client.disconnect();
    }),
  );
}

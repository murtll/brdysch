// Failure-window rate limiting (§7: 10 failures / 15 min). With REDIS_URL configured the counters
// live in Redis so replicas share one budget; otherwise (or when Redis is unreachable) each process
// falls back to the in-memory window.

import type Redis from "ioredis";
import { getSharedRedis, redisKey } from "./redis";

export interface RateLimiter {
  isLimited(key: string, now?: number): Promise<boolean>;
  recordFailure(key: string, now?: number): Promise<void>;
  reset(key: string): Promise<void>;
}

export interface RateLimiterOptions {
  limit: number;
  windowMs: number;
}

const SWEEP_THRESHOLD = 5000;

/** In-memory sliding window of failure timestamps. */
export function createRateLimiter({ limit, windowMs }: RateLimiterOptions): RateLimiter {
  const failures = new Map<string, number[]>();

  function recent(key: string, now: number): number[] {
    return (failures.get(key) ?? []).filter((at) => now - at < windowMs);
  }

  return {
    async isLimited(key, now = Date.now()) {
      const kept = recent(key, now);
      if (kept.length === 0) failures.delete(key);
      else failures.set(key, kept);
      return kept.length >= limit;
    },
    async recordFailure(key, now = Date.now()) {
      const kept = recent(key, now);
      kept.push(now);
      failures.set(key, kept);
      if (failures.size <= SWEEP_THRESHOLD) return;
      for (const [other, stamps] of failures) {
        const live = stamps.filter((at) => now - at < windowMs);
        if (live.length === 0) failures.delete(other);
        else failures.set(other, live);
      }
    },
    async reset(key) {
      failures.delete(key);
    },
  };
}

/** Same sliding window as a Redis sorted set, shared by every replica. */
export function createRedisRateLimiter(redis: Redis, { limit, windowMs }: RateLimiterOptions, prefix: string): RateLimiter {
  const keyFor = (key: string) => `${prefix}:${key}`;
  // Same boundary as the in-memory window: keep failures with `now - at < windowMs`.
  const cutoff = (now: number) => now - windowMs;

  return {
    async isLimited(key, now = Date.now()) {
      const results = await redis
        .multi()
        .zremrangebyscore(keyFor(key), "-inf", cutoff(now))
        .zcard(keyFor(key))
        .exec();
      const count = results?.[1]?.[1];
      return typeof count === "number" && count >= limit;
    },
    async recordFailure(key, now = Date.now()) {
      const member = `${now}:${Math.random().toString(36).slice(2, 10)}`;
      await redis
        .multi()
        .zremrangebyscore(keyFor(key), "-inf", cutoff(now))
        .zadd(keyFor(key), now, member)
        .pexpire(keyFor(key), windowMs)
        .exec();
    },
    async reset(key) {
      await redis.del(keyFor(key));
    },
  };
}

/**
 * Uses `remote()` while it works and falls back to `local` when it is missing or throws, so a Redis
 * outage keeps limiting on each replica instead of failing every login.
 */
export function createFallbackRateLimiter(remote: () => RateLimiter | null, options: RateLimiterOptions): RateLimiter {
  const local = createRateLimiter(options);
  return {
    async isLimited(key, now) {
      try {
        const limiter = remote();
        if (limiter !== null) return await limiter.isLimited(key, now);
      } catch {
        // Fall through to the local window.
      }
      return local.isLimited(key, now);
    },
    async recordFailure(key, now) {
      try {
        const limiter = remote();
        if (limiter !== null) {
          await limiter.recordFailure(key, now);
          return;
        }
      } catch {
        // Fall through to the local window.
      }
      await local.recordFailure(key, now);
    },
    async reset(key) {
      await Promise.allSettled([
        (async () => {
          const limiter = remote();
          if (limiter !== null) await limiter.reset(key);
        })(),
        local.reset(key),
      ]);
    },
  };
}

/** Redis-backed when configured and reachable; degrades to this process' memory on errors. */
export function createSharedRateLimiter(name: string, options: RateLimiterOptions): RateLimiter {
  let shared: RateLimiter | null | undefined;
  const remote = (): RateLimiter | null => {
    if (shared === undefined) {
      const redis = getSharedRedis();
      shared = redis === null ? null : createRedisRateLimiter(redis, options, redisKey("rate", name));
    }
    return shared;
  };
  return createFallbackRateLimiter(remote, options);
}

export const authRateLimiter = createSharedRateLimiter("auth", { limit: 10, windowMs: 15 * 60 * 1000 });

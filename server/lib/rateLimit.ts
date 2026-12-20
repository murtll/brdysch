export interface RateLimiter {
  isLimited(key: string, now?: number): boolean;
  recordFailure(key: string, now?: number): void;
  reset(key: string): void;
}

export interface RateLimiterOptions {
  limit: number;
  windowMs: number;
}

const SWEEP_THRESHOLD = 5000;

/** In-memory sliding window of failure timestamps (§7: 10 failures / 15 min). */
export function createRateLimiter({ limit, windowMs }: RateLimiterOptions): RateLimiter {
  const failures = new Map<string, number[]>();

  function recent(key: string, now: number): number[] {
    return (failures.get(key) ?? []).filter((at) => now - at < windowMs);
  }

  return {
    isLimited(key, now = Date.now()) {
      const kept = recent(key, now);
      if (kept.length === 0) failures.delete(key);
      else failures.set(key, kept);
      return kept.length >= limit;
    },
    recordFailure(key, now = Date.now()) {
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
    reset(key) {
      failures.delete(key);
    },
  };
}

export const authRateLimiter = createRateLimiter({ limit: 10, windowMs: 15 * 60 * 1000 });

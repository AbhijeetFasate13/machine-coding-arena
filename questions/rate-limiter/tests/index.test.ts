import { describe, expect, it } from "vitest";
import {
  RateLimiter,
  type RateLimitPolicy,
  type RateLimitResult,
} from "../src/index.js";

function createClock(start = 0) {
  let current = start;
  return {
    now: () => current,
    advance(ms: number) {
      current += ms;
    },
    set(ms: number) {
      current = ms;
    },
  };
}

function tokenBucket(capacity: number, refillRatePerSecond: number) {
  return {
    kind: "token-bucket" as const,
    capacity,
    refillRatePerSecond,
  };
}

function slidingWindow(limit: number, windowMs: number) {
  return { kind: "sliding-window" as const, limit, windowMs };
}

function allowedCount(results: RateLimitResult[]): number {
  return results.filter((result) => result.allowed).length;
}

describe("RateLimiter — token bucket", () => {
  it("allows exactly the capacity, then rejects without consuming tokens", () => {
    const clock = createClock();
    const limiter = new RateLimiter(tokenBucket(3, 1), { now: clock.now });

    expect(limiter.check("key")).toMatchObject({
      allowed: true,
      remaining: 2,
      retryAfterMs: 0,
      limit: 3,
      policy: "token-bucket",
    });
    expect(limiter.check("key").allowed).toBe(true);
    expect(limiter.check("key").allowed).toBe(true);

    const rejected = limiter.check("key");
    expect(rejected).toMatchObject({
      allowed: false,
      remaining: 0,
      limit: 3,
      policy: "token-bucket",
    });
    expect(rejected.retryAfterMs).toBeGreaterThan(0);
  });

  it("refills continuously based on elapsed milliseconds", () => {
    const clock = createClock();
    const limiter = new RateLimiter(tokenBucket(2, 2), { now: clock.now });

    limiter.check("key");
    limiter.check("key");

    clock.advance(250);
    const half = limiter.check("key");
    expect(half.allowed).toBe(false);
    expect(half.remaining).toBe(0);
    expect(half.retryAfterMs).toBe(250);

    clock.advance(250);
    expect(limiter.check("key")).toMatchObject({
      allowed: true,
      remaining: 0,
      retryAfterMs: 0,
    });
  });

  it("charges a multi-unit cost atomically", () => {
    const clock = createClock();
    const limiter = new RateLimiter(tokenBucket(5, 1), { now: clock.now });

    expect(limiter.check("key", 3)).toMatchObject({
      allowed: true,
      remaining: 2,
    });
    expect(limiter.check("key", 3)).toMatchObject({
      allowed: false,
      remaining: 2,
      retryAfterMs: 1000,
    });

    clock.advance(1000);
    expect(limiter.check("key", 3)).toMatchObject({
      allowed: true,
      remaining: 0,
    });
  });

  it("rejects a cost larger than the bucket without draining it", () => {
    const clock = createClock();
    const limiter = new RateLimiter(tokenBucket(2, 1), { now: clock.now });

    const impossible = limiter.check("key", 3);
    expect(impossible.allowed).toBe(false);
    expect(impossible.retryAfterMs).toBe(Number.POSITIVE_INFINITY);
    expect(impossible.remaining).toBe(2);

    expect(limiter.check("key", 2).allowed).toBe(true);
  });

  it("keeps state independent per key", () => {
    const clock = createClock();
    const limiter = new RateLimiter(tokenBucket(1, 1), { now: clock.now });

    expect(limiter.check("a").allowed).toBe(true);
    expect(limiter.check("b").allowed).toBe(true);
    expect(limiter.check("a").allowed).toBe(false);
    expect(limiter.check("b").allowed).toBe(false);
  });

  it("resets one key or all keys", () => {
    const clock = createClock();
    const limiter = new RateLimiter(tokenBucket(1, 1), { now: clock.now });

    limiter.check("a");
    limiter.check("b");
    limiter.reset("a");
    expect(limiter.check("a").allowed).toBe(true);
    expect(limiter.check("b").allowed).toBe(false);

    limiter.reset();
    expect(limiter.check("b").allowed).toBe(true);
    expect(limiter.check("b").allowed).toBe(false);
    expect(limiter.check("a").allowed).toBe(true);
  });

  it("does not mint tokens when the clock moves backwards", () => {
    const clock = createClock(1000);
    const limiter = new RateLimiter(tokenBucket(2, 1), { now: clock.now });

    limiter.check("key");
    limiter.check("key");

    clock.set(500);
    expect(limiter.check("key").allowed).toBe(false);

    clock.set(2000);
    expect(limiter.check("key").allowed).toBe(true);
  });
});

describe("RateLimiter — sliding window", () => {
  it("allows exactly the limit inside the window", () => {
    const clock = createClock();
    const limiter = new RateLimiter(slidingWindow(2, 1000), { now: clock.now });

    expect(limiter.check("key")).toMatchObject({
      allowed: true,
      remaining: 1,
      retryAfterMs: 0,
      limit: 2,
      policy: "sliding-window",
    });
    expect(limiter.check("key")).toMatchObject({
      allowed: true,
      remaining: 0,
    });
    expect(limiter.check("key")).toMatchObject({
      allowed: false,
      remaining: 0,
      retryAfterMs: 1000,
    });
  });

  it("expires entries exactly at the window boundary", () => {
    const clock = createClock();
    const limiter = new RateLimiter(slidingWindow(2, 1000), { now: clock.now });

    limiter.check("key");
    limiter.check("key");

    clock.advance(999);
    expect(limiter.check("key")).toMatchObject({
      allowed: false,
      retryAfterMs: 1,
    });

    clock.advance(1);
    expect(limiter.check("key")).toMatchObject({
      allowed: true,
      remaining: 1,
    });
  });

  it("slides instead of resetting on fixed boundaries", () => {
    const clock = createClock();
    const limiter = new RateLimiter(slidingWindow(2, 1000), { now: clock.now });

    limiter.check("key");
    clock.advance(500);
    limiter.check("key");

    clock.advance(499);
    expect(limiter.check("key")).toMatchObject({
      allowed: false,
      retryAfterMs: 1,
    });

    clock.advance(1);
    expect(limiter.check("key").allowed).toBe(true);

    clock.advance(1);
    expect(limiter.check("key")).toMatchObject({
      allowed: false,
      retryAfterMs: 499,
    });
  });

  it("charges cost in request units and never over-admits", () => {
    const clock = createClock();
    const limiter = new RateLimiter(slidingWindow(5, 1000), { now: clock.now });

    expect(limiter.check("key", 3)).toMatchObject({
      allowed: true,
      remaining: 2,
    });
    expect(limiter.check("key", 3)).toMatchObject({
      allowed: false,
      remaining: 2,
      retryAfterMs: 1000,
    });

    clock.advance(1000);
    expect(limiter.check("key", 3)).toMatchObject({
      allowed: true,
      remaining: 2,
    });
  });

  it("rejects a cost larger than the window without recording it", () => {
    const clock = createClock();
    const limiter = new RateLimiter(slidingWindow(2, 1000), { now: clock.now });

    const impossible = limiter.check("key", 3);
    expect(impossible.allowed).toBe(false);
    expect(impossible.retryAfterMs).toBe(Number.POSITIVE_INFINITY);
    expect(impossible.remaining).toBe(2);

    expect(limiter.check("key", 2).allowed).toBe(true);
  });

  it("does not record rejected requests", () => {
    const clock = createClock();
    const limiter = new RateLimiter(slidingWindow(1, 1000), { now: clock.now });

    expect(limiter.check("key").allowed).toBe(true);
    clock.advance(500);
    expect(limiter.check("key").allowed).toBe(false);

    clock.advance(500);
    expect(limiter.check("key").allowed).toBe(true);
  });

  it("keeps state independent per key and supports reset", () => {
    const clock = createClock();
    const limiter = new RateLimiter(slidingWindow(1, 1000), { now: clock.now });

    expect(limiter.check("a").allowed).toBe(true);
    expect(limiter.check("b").allowed).toBe(true);
    expect(limiter.check("a").allowed).toBe(false);

    limiter.reset("a");
    expect(limiter.check("a").allowed).toBe(true);
    expect(limiter.check("b").allowed).toBe(false);

    limiter.reset();
    expect(limiter.check("b").allowed).toBe(true);
  });
});

describe("RateLimiter — snapshots and concurrency", () => {
  it("reports token bucket snapshots without mutating state", () => {
    const clock = createClock();
    const limiter = new RateLimiter(tokenBucket(3, 1), { now: clock.now });

    expect(limiter.getSnapshot("key")).toBeUndefined();
    limiter.check("key");

    clock.advance(500);
    expect(limiter.getSnapshot("key")).toMatchObject({
      policy: "token-bucket",
      remaining: 2,
      capacity: 3,
      updatedAt: 0,
    });

    // The snapshot above must not have advanced the bucket.
    expect(limiter.check("key")).toMatchObject({
      allowed: true,
      remaining: 1,
    });
  });

  it("reports sliding window snapshots without mutating state", () => {
    const clock = createClock();
    const limiter = new RateLimiter(slidingWindow(3, 1000), { now: clock.now });

    expect(limiter.getSnapshot("key")).toBeUndefined();
    limiter.check("key", 2);

    expect(limiter.getSnapshot("key")).toMatchObject({
      policy: "sliding-window",
      remaining: 1,
      limit: 3,
      windowMs: 1000,
      entries: 2,
    });

    clock.advance(1000);
    expect(limiter.getSnapshot("key")).toMatchObject({
      remaining: 3,
      entries: 0,
    });

    limiter.check("key");
    expect(limiter.getSnapshot("key")).toMatchObject({ entries: 1, remaining: 2 });
  });

  it("never over-admits under concurrent checks", async () => {
    const limiter = new RateLimiter(slidingWindow(10, 60_000), { now: () => 0 });

    const results = await Promise.all(
      Array.from({ length: 100 }, async () => {
        await Promise.resolve();
        return limiter.check("shared-key");
      }),
    );

    expect(allowedCount(results)).toBe(10);
  });

  it("keeps concurrent token-bucket checks within capacity", async () => {
    const limiter = new RateLimiter(tokenBucket(7, 1), { now: () => 0 });

    const results = await Promise.all(
      Array.from({ length: 50 }, async () => {
        await Promise.resolve();
        return limiter.check("shared-key");
      }),
    );

    expect(allowedCount(results)).toBe(7);
  });
});

describe("RateLimiter — validation", () => {
  it.each<[string, RateLimitPolicy]>([
    ["zero capacity", tokenBucket(0, 1)],
    ["fractional capacity", tokenBucket(1.5, 1)],
    ["zero refill", tokenBucket(1, 0)],
    ["negative refill", tokenBucket(1, -1)],
    ["infinite refill", tokenBucket(1, Number.POSITIVE_INFINITY)],
    ["zero limit", slidingWindow(0, 1000)],
    ["negative window", slidingWindow(1, -1)],
    ["fractional window", slidingWindow(1, 1000.5)],
    ["unknown kind", { kind: "leaky-bucket" } as unknown as RateLimitPolicy],
  ])("rejects invalid policy: %s", (_label, policy) => {
    expect(() => new RateLimiter(policy)).toThrow(RangeError);
  });

  it("rejects invalid keys and costs", () => {
    const limiter = new RateLimiter(slidingWindow(1, 1000));

    expect(() => limiter.check("")).toThrow(TypeError);
    expect(() => limiter.check("key", 0)).toThrow(RangeError);
    expect(() => limiter.check("key", -1)).toThrow(RangeError);
    expect(() => limiter.check("key", 1.5)).toThrow(RangeError);
  });
});

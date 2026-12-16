export type TokenBucketPolicy = {
  kind: "token-bucket";
  capacity: number;
  refillRatePerSecond: number;
};

export type SlidingWindowPolicy = {
  kind: "sliding-window";
  limit: number;
  windowMs: number;
};

export type RateLimitPolicy = TokenBucketPolicy | SlidingWindowPolicy;

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
  limit: number;
  policy: "token-bucket" | "sliding-window";
}

export type RateLimitSnapshot =
  | {
      policy: "token-bucket";
      remaining: number;
      capacity: number;
      updatedAt: number;
    }
  | {
      policy: "sliding-window";
      remaining: number;
      limit: number;
      windowMs: number;
      entries: number;
    };

export interface RateLimiterOptions {
  now?: () => number;
}

type BucketState = {
  tokens: number;
  updatedAt: number;
};

type WindowState = {
  timestamps: number[];
};

const EPSILON = 1e-9;

function assertKey(key: string): void {
  if (typeof key !== "string" || key.length === 0) {
    throw new TypeError("key must be a non-empty string");
  }
}

function assertCost(cost: number): void {
  if (!Number.isInteger(cost) || cost <= 0) {
    throw new RangeError("cost must be a positive integer");
  }
}

export class RateLimiter {
  private readonly policy: RateLimitPolicy;
  private readonly now: () => number;
  private readonly buckets = new Map<string, BucketState>();
  private readonly windows = new Map<string, WindowState>();

  constructor(policy: RateLimitPolicy, options: RateLimiterOptions = {}) {
    validatePolicy(policy);
    if (options.now !== undefined && typeof options.now !== "function") {
      throw new TypeError("options.now must be a function");
    }
    this.policy = policy;
    this.now = options.now ?? (() => Date.now());
  }

  check(key: string, cost = 1): RateLimitResult {
    assertKey(key);
    assertCost(cost);

    if (this.policy.kind === "token-bucket") {
      return this.checkTokenBucket(key, cost);
    }
    return this.checkSlidingWindow(key, cost);
  }

  reset(key?: string): void {
    if (key !== undefined) {
      assertKey(key);
      this.buckets.delete(key);
      this.windows.delete(key);
      return;
    }
    this.buckets.clear();
    this.windows.clear();
  }

  getSnapshot(key: string): RateLimitSnapshot | undefined {
    if (typeof key !== "string") {
      throw new TypeError("key must be a string");
    }

    if (this.policy.kind === "token-bucket") {
      const state = this.buckets.get(key);
      if (!state) return undefined;
      const elapsed = Math.max(0, this.now() - state.updatedAt);
      const tokens = Math.min(
        this.policy.capacity,
        state.tokens + (elapsed * this.policy.refillRatePerSecond) / 1000,
      );
      return {
        policy: "token-bucket",
        remaining: Math.floor(tokens + EPSILON),
        capacity: this.policy.capacity,
        updatedAt: state.updatedAt,
      };
    }

    const state = this.windows.get(key);
    if (!state) return undefined;
    const cutoff = this.now() - this.policy.windowMs;
    const entries = state.timestamps.filter((timestamp) => timestamp > cutoff).length;
    return {
      policy: "sliding-window",
      remaining: this.policy.limit - entries,
      limit: this.policy.limit,
      windowMs: this.policy.windowMs,
      entries,
    };
  }

  private checkTokenBucket(key: string, cost: number): RateLimitResult {
    const { capacity, refillRatePerSecond } = this.policy as TokenBucketPolicy;
    const now = this.now();
    let state = this.buckets.get(key);
    if (!state) {
      state = { tokens: capacity, updatedAt: now };
      this.buckets.set(key, state);
    }

    const elapsed = Math.max(0, now - state.updatedAt);
    if (elapsed > 0) {
      state.tokens = Math.min(
        capacity,
        state.tokens + (elapsed * refillRatePerSecond) / 1000,
      );
      state.updatedAt = now;
    }

    if (cost > capacity) {
      return {
        allowed: false,
        remaining: Math.floor(state.tokens + EPSILON),
        retryAfterMs: Number.POSITIVE_INFINITY,
        limit: capacity,
        policy: "token-bucket",
      };
    }

    if (state.tokens + EPSILON >= cost) {
      state.tokens = Math.max(0, state.tokens - cost);
      return {
        allowed: true,
        remaining: Math.floor(state.tokens + EPSILON),
        retryAfterMs: 0,
        limit: capacity,
        policy: "token-bucket",
      };
    }

    const missing = cost - state.tokens;
    return {
      allowed: false,
      remaining: Math.floor(state.tokens + EPSILON),
      retryAfterMs: Math.max(
        1,
        Math.ceil((missing / refillRatePerSecond) * 1000 - EPSILON),
      ),
      limit: capacity,
      policy: "token-bucket",
    };
  }

  private checkSlidingWindow(key: string, cost: number): RateLimitResult {
    const { limit, windowMs } = this.policy as SlidingWindowPolicy;
    const now = this.now();
    let state = this.windows.get(key);
    if (!state) {
      state = { timestamps: [] };
      this.windows.set(key, state);
    }

    const cutoff = now - windowMs;
    let expired = 0;
    while (expired < state.timestamps.length && state.timestamps[expired] <= cutoff) {
      expired += 1;
    }
    if (expired > 0) {
      state.timestamps.splice(0, expired);
    }

    const entries = state.timestamps.length;
    const remaining = Math.max(0, limit - entries);

    if (cost > limit) {
      return {
        allowed: false,
        remaining,
        retryAfterMs: Number.POSITIVE_INFINITY,
        limit,
        policy: "sliding-window",
      };
    }

    if (entries + cost <= limit) {
      for (let index = 0; index < cost; index += 1) {
        state.timestamps.push(now);
      }
      return {
        allowed: true,
        remaining: Math.max(0, limit - entries - cost),
        retryAfterMs: 0,
        limit,
        policy: "sliding-window",
      };
    }

    const needed = entries + cost - limit;
    const blockingTimestamp = state.timestamps[needed - 1];
    return {
      allowed: false,
      remaining,
      retryAfterMs: Math.max(1, Math.ceil(blockingTimestamp + windowMs - now)),
      limit,
      policy: "sliding-window",
    };
  }
}

function validatePolicy(policy: RateLimitPolicy): void {
  if (!policy || typeof policy !== "object") {
    throw new TypeError("policy must be an object");
  }

  if (policy.kind === "token-bucket") {
    if (!Number.isInteger(policy.capacity) || policy.capacity <= 0) {
      throw new RangeError("capacity must be a positive integer");
    }
    if (
      typeof policy.refillRatePerSecond !== "number" ||
      !Number.isFinite(policy.refillRatePerSecond) ||
      policy.refillRatePerSecond <= 0
    ) {
      throw new RangeError("refillRatePerSecond must be a positive finite number");
    }
    return;
  }

  if (policy.kind === "sliding-window") {
    if (!Number.isInteger(policy.limit) || policy.limit <= 0) {
      throw new RangeError("limit must be a positive integer");
    }
    if (!Number.isInteger(policy.windowMs) || policy.windowMs <= 0) {
      throw new RangeError("windowMs must be a positive integer");
    }
    return;
  }

  throw new RangeError(`unknown policy kind: ${(policy as { kind?: unknown }).kind}`);
}

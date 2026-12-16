export type TokenBucketPolicy = {
  kind: "token-bucket";
  /** Maximum number of tokens in the bucket. */
  capacity: number;
  /** Tokens added per second. */
  refillRatePerSecond: number;
};

export type SlidingWindowPolicy = {
  kind: "sliding-window";
  /** Maximum number of request units allowed in the window. */
  limit: number;
  /** Window length in milliseconds. */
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
  /** Injected millisecond clock. Defaults to Date.now. */
  now?: () => number;
}

export class RateLimiter {
  private readonly policy: RateLimitPolicy;
  private readonly now: () => number;

  constructor(policy: RateLimitPolicy, options: RateLimiterOptions = {}) {
    this.policy = policy;
    this.now = options.now ?? (() => Date.now());

    // TODO: validate the policy and prepare the per-key state.
  }

  check(_key: string, _cost = 1): RateLimitResult {
    throw new Error("Not implemented: RateLimiter.check");
  }

  reset(_key?: string): void {
    throw new Error("Not implemented: RateLimiter.reset");
  }

  getSnapshot(_key: string): RateLimitSnapshot | undefined {
    throw new Error("Not implemented: RateLimiter.getSnapshot");
  }
}

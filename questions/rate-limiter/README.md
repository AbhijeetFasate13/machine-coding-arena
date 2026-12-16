# Rate Limiter

**Easy · 45 minutes · Build · API Design, Backend, Concurrency, In-Memory, Rate Limiting**

You are building the rate-limiting layer for an LLM API gateway. Every request is
tagged with an API key, and the gateway must enforce per-key quotas without
calling out to Redis or any other external service. The limiter has to work under
concurrent request handling, support two different policies, and expose enough
information for the gateway to return useful `Retry-After` headers.

## What you are building

Implement an in-memory `RateLimiter` in `src/index.ts`. It supports two policies:

1. **Token bucket** — a bucket of `capacity` tokens refills continuously at
   `refillRatePerSecond`. A request costs one token by default, but callers can
   pass a larger cost (for example, a long-context LLM call costs 5 tokens).
2. **Sliding window** — at most `limit` request units may be accepted in any
   rolling `windowMs` window. This is stricter than a fixed window because a
   burst at the end of one window cannot combine with a burst at the start of
   the next.

The limiter is pure in-memory and synchronous. JavaScript's event loop gives a
synchronous `check()` call atomicity, so the implementation must not introduce
`await` inside the read-modify-write path. It must also be correct when many
callers race to call `check()` for the same key.

## Public API

```ts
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

export class RateLimiter {
  constructor(policy: RateLimitPolicy, options?: { now?: () => number });
  check(key: string, cost?: number): RateLimitResult;
  reset(key?: string): void;
  getSnapshot(key: string): RateLimitSnapshot | undefined;
}
```

`options.now` is an injected millisecond clock. It defaults to `Date.now` and
must be used for every time calculation so tests are deterministic.

## Requirements

### Configuration

- `capacity` and `limit` must be positive integers.
- `refillRatePerSecond` must be a positive finite number.
- `windowMs` must be a positive integer.
- Invalid configuration throws `RangeError` from the constructor.

### `check(key, cost = 1)`

- `key` must be a non-empty string; otherwise throw `TypeError`.
- `cost` must be a positive integer; otherwise throw `RangeError`.
- Each key has independent state. A new key starts with a full bucket / an
  empty window.
- **Token bucket**
  - The bucket starts full.
  - Refill is continuous, not tick-based:
    `tokens = min(capacity, tokens + elapsedMs * refillRatePerSecond / 1000)`.
  - On success, subtract `cost` tokens and return `allowed: true`,
    `remaining: floor(tokens)`, `retryAfterMs: 0`.
  - On failure, do not consume tokens. Return `allowed: false`,
    `remaining: floor(tokens)`, and the smallest whole millisecond until
    `cost` tokens are available.
  - A request whose `cost` exceeds `capacity` can never succeed. Return
    `retryAfterMs: Infinity`.
- **Sliding window**
  - Store the timestamp of every accepted request unit (a `cost` of 5 consumes
    five units at the same timestamp).
  - Prune timestamps where `timestamp <= now - windowMs` before deciding.
  - If `entries + cost <= limit`, accept and record `cost` entries.
  - Otherwise reject without recording anything. `retryAfterMs` is the time
    until enough of the oldest entries expire to make room for `cost` units.
  - A request whose `cost` exceeds `limit` can never succeed. Return
    `retryAfterMs: Infinity`.
- `remaining` is never negative and always a whole number.
- `retryAfterMs` is always `0` for an allowed request and a positive number (or
  `Infinity`) for a rejected request. Round up to the next millisecond.

### `reset(key?)`

- With a key, delete only that key's state.
- Without a key, delete all state.
- Resetting an unknown key is a no-op.

### `getSnapshot(key)`

- Return `undefined` for an unknown key.
- Token bucket snapshots report the current floor of available tokens and the
  last time the bucket was refilled.
- Sliding window snapshots report the number of live entries and the remaining
  capacity.
- Reading a snapshot must not mutate state.

### Concurrency

- `check()` must perform its read-modify-write atomically. Do not make it
  `async`, and do not add `await` between reading and updating state.
- Tests will launch many concurrent checks against the same key and assert that
  the number of accepted units never exceeds the configured limit.

## Examples

```ts
const limiter = new RateLimiter(
  { kind: "token-bucket", capacity: 2, refillRatePerSecond: 1 },
  { now: () => 0 },
);

limiter.check("key"); // { allowed: true,  remaining: 1, retryAfterMs: 0, ... }
limiter.check("key"); // { allowed: true,  remaining: 0, retryAfterMs: 0, ... }
limiter.check("key"); // { allowed: false, remaining: 0, retryAfterMs: 1000, ... }
```

```ts
const limiter = new RateLimiter(
  { kind: "sliding-window", limit: 2, windowMs: 1000 },
  { now: () => 0 },
);

limiter.check("key"); // allowed
limiter.check("key"); // allowed
limiter.check("key"); // rejected, retryAfterMs = 1000
```

## Constraints

- Pure in-memory. No Redis, no database, no filesystem.
- No new dependencies.
- Keep the public API exactly as specified — the tests import it directly.
- Do not use real timers in the implementation; use the injected clock.

## Running the tests

```bash
mc test rate-limiter
```

Reference solution: `mc test rate-limiter --solution`.

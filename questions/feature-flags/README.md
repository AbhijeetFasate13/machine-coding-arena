# Feature flag

**Medium · 60 minutes · Build · Hashing, Locking, Deterministic Assignment, Feature Flags**

Feature flags gate risky launches. Percentage rollouts must be consistent: the
same user must always land in the same bucket for a given flag, on every
instance, with no randomness and no shared database.

## What you are building

Implement `FeatureFlagService` and `bucketFor` in `src/index.ts`.

## Public API

```ts
export interface FlagUser { id: string; country?: string; tier?: string }
export interface FlagRule {
  allowUserIds?: string[];
  denyUserIds?: string[];
  countries?: string[];
  tiers?: string[];
  rolloutPercent?: number;
}
export interface FeatureFlag {
  key: string;
  enabled: boolean;
  defaultValue: boolean;
  rules: FlagRule[];
}
export function bucketFor(flagKey: string, userId: string): number; // 0..99
export class FeatureFlagService {
  defineFlag(flag: FeatureFlag): void;
  removeFlag(key: string): boolean;
  evaluate(key: string, user: FlagUser): boolean;
}
```

## Requirements

### Deterministic buckets

- `bucketFor` is FNV-1a 32-bit over `` `${flagKey}:${userId}` `` modulo 100.
  It is a pure function: same inputs, same bucket, on any instance or machine.
  Never use `Math.random`.

### Evaluation

- Unknown flag: throw an `Error` whose message contains `unknown flag`.
  Invalid `user.id` (empty/non-string) throws `TypeError`.
- A disabled flag always returns `defaultValue`.
- Otherwise rules are tried in order; the first matching rule returns `true`.
  A rule matches when **all** of its present conditions pass:
  - `denyUserIds` containing the user rejects the rule (deny beats allow).
  - A non-empty `allowUserIds` must contain the user.
  - `countries` (case-insensitive) must contain `user.country`; a user with no
    country fails a country-targeted rule. Same for `tiers` (exact match).
  - `rolloutPercent` requires `bucketFor(key, user.id) < rolloutPercent`
    (so 0 disables and 100 always passes targeting).
- If no rule matches, return `defaultValue`.

### Lifecycle and validation

- `defineFlag` validates (non-empty key, boolean `enabled`/`defaultValue`,
  rules array, string-array fields, integer `rolloutPercent` 0–100) and
  replaces any flag with the same key. It stores a copy.
- `removeFlag` returns whether a flag existed.

## Examples

```ts
const flags = new FeatureFlagService();
flags.defineFlag({
  key: "checkout-v2",
  enabled: true,
  defaultValue: false,
  rules: [{ countries: ["DE"], rolloutPercent: 25 }],
});
flags.evaluate("checkout-v2", { id: "u1", country: "DE" }); // deterministic per user
```

## Constraints

- Pure in-memory; no dependencies; no randomness or clocks.

## Running the tests

```bash
mc test feature-flags
```

Reference solution: `mc test feature-flags --solution`.

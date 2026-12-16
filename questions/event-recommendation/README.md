# Event Recommendation System

**Medium · 60 minutes · Debug · AI Coding, Debugging, Design Patterns, Rule Engine, Ranking**

A city-events app recommends events with a small composable rule engine. Users
complain that faraway weekday events rank first, that a rule behaves differently
the second time it runs, and that the same event appears in two result tiers at
once.

## What you are building

Repair the rule engine in `src/index.ts`: `LocationRule`, `WeekendRule`,
`BudgetRule`, and `EventRecommender`.

### Symptoms

- A faraway, different-city event is treated as location-eligible.
- The weekend rule depends on the server's local timezone.
- `BudgetRule` remembers previous evaluations, so identical calls stop matching.
- `fallback` repeats events that already appear in `partial`.

## Public API

```ts
export interface UserProfile {
  id: string;
  city: string;
  latitude: number;
  longitude: number;
  maxDistanceKm: number;
  budgetCents: number;
}
export interface Event {
  id: string;
  title: string;
  city: string;
  latitude: number;
  longitude: number;
  startsAt: number; // epoch ms
  priceCents: number;
}
export interface RuleEvaluation { eligible: boolean; score: number } // score 0..1
export interface RecommendationRule {
  readonly id: string;
  evaluate(user: UserProfile, event: Event): RuleEvaluation;
}
export interface ScoredEvent { eventId: string; score: number; matchedRuleIds: string[] }
export interface TieredRecommendations {
  strong: ScoredEvent[];
  partial: ScoredEvent[];
  fallback: ScoredEvent[];
}
```

## Requirements

- **LocationRule** (`id: "location"`): eligible when the event city matches the
  user's city (case/whitespace-insensitive, score 1) or when the haversine
  distance is within `maxDistanceKm` (score 0.5). Otherwise ineligible, score 0.
- **WeekendRule** (`id: "weekend"`): eligible on Saturday/Sunday **in UTC**,
  score 1; otherwise 0.
- **BudgetRule** (`id: "budget"`): eligible when `priceCents <= budgetCents`;
  score `1 - priceCents / budgetCents` (rounded to 4 decimals), or 1 for a
  zero-budget free event. Rules are **stateless**: evaluating the same
  `(user, event)` twice yields the same result, and a rule instance can be
  reused across recommenders and calls.
- **EventRecommender**: defaults to the three rules above. `registerRule`
  rejects duplicate rule ids (`RangeError`). `recommend` requires at least one
  rule, validates user/events, and rejects duplicate event ids.
- Tiers (no event appears twice): `strong` matched every rule; `partial`
  matched at least `ceil(rules / 2)` but not all; `fallback` is everything
  else. Each tier is sorted by score descending, then `eventId` ascending.
  `score` is the mean of rule scores, rounded to 4 decimals;
  `matchedRuleIds` is sorted ascending.
- Invalid evaluations from a custom rule (non-boolean `eligible`, score outside
  0–1) throw `RangeError`.

## Examples

```ts
const recommender = new EventRecommender();
const result = recommender.recommend(user, [event]);
// A same-city Saturday event within budget lands in `strong` with
// matchedRuleIds ["budget", "location", "weekend"].
```

## Constraints

- Pure in-memory; no dependencies; no real clock reads (use `startsAt`).
- Deterministic UTC date handling.
- Keep the public API exactly as specified.

## Running the tests

```bash
mc test event-recommendation
```

Reference solution: `mc test event-recommendation --solution`.

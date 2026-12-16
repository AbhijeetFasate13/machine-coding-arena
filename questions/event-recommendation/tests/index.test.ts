import { describe, expect, it } from "vitest";
import {
  BudgetRule,
  EventRecommender,
  LocationRule,
  WeekendRule,
  type Event,
  type UserProfile,
} from "../src/index.js";

const SATURDAY = Date.UTC(2024, 5, 15, 12, 0, 0);
const SUNDAY = Date.UTC(2024, 5, 16, 12, 0, 0);
const MONDAY = Date.UTC(2024, 5, 17, 12, 0, 0);

const user: UserProfile = {
  id: "u1",
  city: "Berlin",
  latitude: 52.52,
  longitude: 13.405,
  maxDistanceKm: 50,
  budgetCents: 10_000,
};

function event(partial: Partial<Event> = {}): Event {
  return {
    id: "e1",
    title: "Show",
    city: "Berlin",
    latitude: 52.52,
    longitude: 13.405,
    startsAt: SATURDAY,
    priceCents: 5_000,
    ...partial,
  };
}

describe("LocationRule", () => {
  it("scores same-city events 1 and makes them eligible", () => {
    expect(new LocationRule().evaluate(user, event())).toEqual({ eligible: true, score: 1 });
  });

  it("is case/whitespace-insensitive about cities", () => {
    expect(new LocationRule().evaluate(user, event({ city: "  berlin " })).eligible).toBe(true);
  });

  it("accepts nearby other-city events at 0.5 and rejects far ones", () => {
    const rule = new LocationRule();
    const nearby = event({ city: "Potsdam", latitude: 52.4, longitude: 13.06 });
    expect(rule.evaluate(user, nearby)).toEqual({ eligible: true, score: 0.5 });
    const far = event({ city: "Munich", latitude: 48.14, longitude: 11.58 });
    expect(rule.evaluate(user, far)).toEqual({ eligible: false, score: 0 });
  });
});

describe("WeekendRule", () => {
  it("treats Saturday and Sunday (UTC) as weekend", () => {
    const rule = new WeekendRule();
    expect(rule.evaluate(user, event({ startsAt: SATURDAY }))).toEqual({ eligible: true, score: 1 });
    expect(rule.evaluate(user, event({ startsAt: SUNDAY })).eligible).toBe(true);
    expect(rule.evaluate(user, event({ startsAt: MONDAY }))).toEqual({ eligible: false, score: 0 });
  });
});

describe("BudgetRule", () => {
  it("is eligible at or under budget with a scaled score", () => {
    const rule = new BudgetRule();
    expect(rule.evaluate(user, event({ priceCents: 5_000 }))).toEqual({ eligible: true, score: 0.5 });
    expect(rule.evaluate(user, event({ priceCents: 10_000 }))).toEqual({ eligible: true, score: 0 });
    expect(rule.evaluate(user, event({ priceCents: 10_001 })).eligible).toBe(false);
  });

  it("is stateless across evaluations", () => {
    const rule = new BudgetRule();
    const pricey = event({ priceCents: 9_000 });
    expect(rule.evaluate(user, pricey).eligible).toBe(true);
    // A second identical evaluation must not accumulate spend.
    expect(rule.evaluate(user, pricey).eligible).toBe(true);
    expect(rule.evaluate(user, event({ priceCents: 100 })).eligible).toBe(true);
  });
});

describe("EventRecommender", () => {
  it("tiers events into strong, partial, and fallback without duplicates", () => {
    const recommender = new EventRecommender();
    const strong = event({ id: "strong" }); // Berlin, Saturday, affordable
    const partial = event({
      id: "partial",
      city: "Munich",
      latitude: 48.14,
      longitude: 11.58,
      startsAt: MONDAY,
    }); // only budget matches -> not partial (needs >=2 of 3)
    const mid = event({ id: "mid", startsAt: MONDAY }); // location + budget
    const result = recommender.recommend(user, [strong, partial, mid]);

    expect(result.strong.map((e) => e.eventId)).toEqual(["strong"]);
    expect(result.partial.map((e) => e.eventId)).toEqual(["mid"]);
    expect(result.fallback.map((e) => e.eventId)).toEqual(["partial"]);

    const placed = [...result.strong, ...result.partial, ...result.fallback].map((e) => e.eventId);
    expect(new Set(placed).size).toBe(placed.length);
  });

  it("orders by score descending then event id ascending", () => {
    const recommender = new EventRecommender();
    const a = event({ id: "b-event", priceCents: 8_000 });
    const b = event({ id: "a-event", priceCents: 8_000 });
    const c = event({ id: "c-event", priceCents: 1_000 });
    const result = recommender.recommend(user, [a, b, c]);
    expect(result.strong.map((e) => e.eventId)).toEqual(["c-event", "a-event", "b-event"]);
  });

  it("reuses rules statelessly across recommend() calls", () => {
    const recommender = new EventRecommender();
    const events = [event({ id: "e1", priceCents: 9_000 })];
    const first = recommender.recommend(user, events);
    const second = recommender.recommend(user, events);
    expect(second).toEqual(first);
    expect(second.strong).toHaveLength(1);
  });

  it("supports custom rules and rejects duplicate rule ids", () => {
    const recommender = new EventRecommender([new BudgetRule()]);
    expect(() => recommender.registerRule(new BudgetRule())).toThrow(RangeError);
    const result = recommender.recommend(user, [event({ priceCents: 20_000 })]);
    expect(result.fallback).toHaveLength(1);
    expect(result.strong).toHaveLength(0);
  });

  it("rejects duplicate event ids and invalid inputs", () => {
    const recommender = new EventRecommender();
    expect(() => recommender.recommend(user, [event(), event()])).toThrow(RangeError);
    expect(() => recommender.recommend({ ...user, budgetCents: -1 }, [event()])).toThrow(RangeError);
    expect(() => recommender.recommend(user, [event({ priceCents: 1.5 })])).toThrow(RangeError);
    expect(() => new EventRecommender([]).recommend(user, [event()])).toThrow();
  });

  it("returns matched rule ids sorted", () => {
    const recommender = new EventRecommender();
    const result = recommender.recommend(user, [event()]);
    expect(result.strong[0]!.matchedRuleIds).toEqual(["budget", "location", "weekend"]);
  });
});

export interface UserProfile {
  id: string;
  city: string;
  latitude: number;
  longitude: number;
  /** Maximum distance the user will travel, in kilometers. */
  maxDistanceKm: number;
  /** Total event budget, in integer cents. */
  budgetCents: number;
}

export interface Event {
  id: string;
  title: string;
  city: string;
  latitude: number;
  longitude: number;
  /** Start time as epoch milliseconds. */
  startsAt: number;
  /** Ticket price, in integer cents. */
  priceCents: number;
}

export interface RuleEvaluation {
  eligible: boolean;
  /** Contribution on a 0–1 scale. */
  score: number;
}

export interface RecommendationRule {
  readonly id: string;
  evaluate(user: UserProfile, event: Event): RuleEvaluation;
}

export interface ScoredEvent {
  eventId: string;
  score: number;
  matchedRuleIds: string[];
}

export interface TieredRecommendations {
  strong: ScoredEvent[];
  partial: ScoredEvent[];
  fallback: ScoredEvent[];
}

const EARTH_RADIUS_KM = 6371;

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function normalizeCity(city: string): string {
  return city.trim().toLowerCase();
}

function toRadians(value: number): number {
  return (value * Math.PI) / 180;
}

function distanceKm(
  fromLatitude: number,
  fromLongitude: number,
  toLatitude: number,
  toLongitude: number,
): number {
  const deltaLatitude = toRadians(toLatitude - fromLatitude);
  const deltaLongitude = toRadians(toLongitude - fromLongitude);
  const a =
    Math.sin(deltaLatitude / 2) ** 2 +
    Math.cos(toRadians(fromLatitude)) *
      Math.cos(toRadians(toLatitude)) *
      Math.sin(deltaLongitude / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(a));
}

function compareScoredEvents(left: ScoredEvent, right: ScoredEvent): number {
  if (left.score !== right.score) {
    return right.score - left.score;
  }
  if (left.eventId < right.eventId) return -1;
  if (left.eventId > right.eventId) return 1;
  return 0;
}

function assertRule(rule: RecommendationRule): void {
  if (!rule || typeof rule !== "object") {
    throw new TypeError("rule must be an object");
  }
  if (typeof rule.id !== "string" || rule.id.trim().length === 0) {
    throw new TypeError("rule.id must be a non-empty string");
  }
  if (typeof rule.evaluate !== "function") {
    throw new TypeError("rule.evaluate must be a function");
  }
}

function assertUser(user: UserProfile): void {
  if (!user || typeof user !== "object") {
    throw new TypeError("user must be an object");
  }
  if (typeof user.id !== "string" || user.id.trim().length === 0) {
    throw new TypeError("user.id must be a non-empty string");
  }
  if (typeof user.city !== "string") {
    throw new TypeError("user.city must be a string");
  }
  if (!Number.isFinite(user.latitude) || !Number.isFinite(user.longitude)) {
    throw new TypeError("user coordinates must be finite numbers");
  }
  if (!Number.isFinite(user.maxDistanceKm) || user.maxDistanceKm < 0) {
    throw new RangeError("user.maxDistanceKm must be a non-negative number");
  }
  if (!Number.isInteger(user.budgetCents) || user.budgetCents < 0) {
    throw new RangeError("user.budgetCents must be a non-negative integer");
  }
}

function assertEvent(event: Event): void {
  if (!event || typeof event !== "object") {
    throw new TypeError("event must be an object");
  }
  if (typeof event.id !== "string" || event.id.trim().length === 0) {
    throw new TypeError("event.id must be a non-empty string");
  }
  if (typeof event.city !== "string") {
    throw new TypeError("event.city must be a string");
  }
  if (!Number.isFinite(event.latitude) || !Number.isFinite(event.longitude)) {
    throw new TypeError("event coordinates must be finite numbers");
  }
  if (!Number.isFinite(event.startsAt)) {
    throw new TypeError("event.startsAt must be a finite epoch millisecond value");
  }
  if (!Number.isInteger(event.priceCents) || event.priceCents < 0) {
    throw new RangeError("event.priceCents must be a non-negative integer");
  }
}

export class LocationRule implements RecommendationRule {
  readonly id = "location";

  evaluate(user: UserProfile, event: Event): RuleEvaluation {
    const sameCity = normalizeCity(event.city) === normalizeCity(user.city);
    const withinDistance =
      distanceKm(user.latitude, user.longitude, event.latitude, event.longitude) <=
      user.maxDistanceKm;

    return {
      eligible: sameCity || withinDistance,
      score: sameCity ? 1 : withinDistance ? 0.5 : 0,
    };
  }
}

export class WeekendRule implements RecommendationRule {
  readonly id = "weekend";

  evaluate(_user: UserProfile, event: Event): RuleEvaluation {
    const day = new Date(event.startsAt).getUTCDay();
    const eligible = day === 0 || day === 6;
    return { eligible, score: eligible ? 1 : 0 };
  }
}

export class BudgetRule implements RecommendationRule {
  readonly id = "budget";

  evaluate(user: UserProfile, event: Event): RuleEvaluation {
    const eligible = event.priceCents <= user.budgetCents;
    const score =
      eligible && user.budgetCents > 0
        ? round4(1 - event.priceCents / user.budgetCents)
        : eligible
          ? 1
          : 0;
    return { eligible, score };
  }
}

export class EventRecommender {
  private readonly rules: RecommendationRule[] = [];

  constructor(rules: RecommendationRule[] = [new LocationRule(), new WeekendRule(), new BudgetRule()]) {
    for (const rule of rules) {
      this.registerRule(rule);
    }
  }

  registerRule(rule: RecommendationRule): void {
    assertRule(rule);
    if (this.rules.some((existing) => existing.id === rule.id)) {
      throw new RangeError(`duplicate rule id: ${rule.id}`);
    }
    this.rules.push(rule);
  }

  recommend(user: UserProfile, events: Event[]): TieredRecommendations {
    if (this.rules.length === 0) {
      throw new Error("at least one rule is required");
    }
    assertUser(user);
    if (!Array.isArray(events)) {
      throw new TypeError("events must be an array");
    }

    const seen = new Set<string>();
    const scored: ScoredEvent[] = [];
    for (const event of events) {
      assertEvent(event);
      if (seen.has(event.id)) {
        throw new RangeError(`duplicate event id: ${event.id}`);
      }
      seen.add(event.id);
      scored.push(this.scoreEvent(user, event));
    }

    const threshold = Math.ceil(this.rules.length / 2);
    const strong = scored.filter(
      (event) => event.matchedRuleIds.length === this.rules.length,
    );
    const partial = scored.filter(
      (event) =>
        event.matchedRuleIds.length >= threshold &&
        event.matchedRuleIds.length < this.rules.length,
    );
    const placedIds = new Set(
      [...strong, ...partial].map((event) => event.eventId),
    );
    const fallback = scored.filter((event) => !placedIds.has(event.eventId));

    return {
      strong: strong.sort(compareScoredEvents),
      partial: partial.sort(compareScoredEvents),
      fallback: fallback.sort(compareScoredEvents),
    };
  }

  private scoreEvent(user: UserProfile, event: Event): ScoredEvent {
    const matchedRuleIds: string[] = [];
    let total = 0;

    for (const rule of this.rules) {
      const evaluation = rule.evaluate(user, event);
      if (
        !evaluation ||
        typeof evaluation.eligible !== "boolean" ||
        !Number.isFinite(evaluation.score) ||
        evaluation.score < 0 ||
        evaluation.score > 1
      ) {
        throw new RangeError(`rule "${rule.id}" returned an invalid evaluation`);
      }
      total += evaluation.score;
      if (evaluation.eligible) {
        matchedRuleIds.push(rule.id);
      }
    }

    return {
      eventId: event.id,
      score: round4(total / this.rules.length),
      matchedRuleIds: matchedRuleIds.sort(),
    };
  }
}

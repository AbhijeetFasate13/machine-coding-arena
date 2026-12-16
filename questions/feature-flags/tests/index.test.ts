import { describe, expect, it } from "vitest";
import { bucketFor, FeatureFlagService, type FeatureFlag } from "../src/index.js";

function flag(partial: Partial<FeatureFlag> = {}): FeatureFlag {
  return { key: "checkout-v2", enabled: true, defaultValue: false, rules: [], ...partial };
}

const user = (id: string, extra: object = {}) => ({ id, ...extra });

describe("bucketFor", () => {
  it("is deterministic and within 0..99", () => {
    for (const id of ["u1", "alice", "bob-42", "x".repeat(50)]) {
      const bucket = bucketFor("checkout-v2", id);
      expect(bucket).toBe(bucketFor("checkout-v2", id));
      expect(bucket).toBeGreaterThanOrEqual(0);
      expect(bucket).toBeLessThanOrEqual(99);
      expect(Number.isInteger(bucket)).toBe(true);
    }
  });

  it("spreads different users across buckets", () => {
    const buckets = new Set(Array.from({ length: 50 }, (_, i) => bucketFor("f", `user-${i}`)));
    expect(buckets.size).toBeGreaterThan(20);
  });
});

describe("FeatureFlagService — evaluation", () => {
  it("returns defaultValue when no rule matches or the flag is disabled", () => {
    const service = new FeatureFlagService();
    service.defineFlag(flag({ defaultValue: true }));
    expect(service.evaluate("checkout-v2", user("u1"))).toBe(true);

    service.defineFlag(flag({ enabled: false, defaultValue: false, rules: [{}] }));
    expect(service.evaluate("checkout-v2", user("u1"))).toBe(false);
  });

  it("matches allowlisted users and honors deny precedence", () => {
    const service = new FeatureFlagService();
    service.defineFlag(
      flag({ rules: [{ allowUserIds: ["amy", "zed"], denyUserIds: ["zed"] }] }),
    );
    expect(service.evaluate("checkout-v2", user("amy"))).toBe(true);
    expect(service.evaluate("checkout-v2", user("zed"))).toBe(false);
    expect(service.evaluate("checkout-v2", user("bob"))).toBe(false);
  });

  it("filters by country (case-insensitive) and tier", () => {
    const service = new FeatureFlagService();
    service.defineFlag(flag({ rules: [{ countries: ["DE", "fr"], tiers: ["pro"] }] }));
    expect(service.evaluate("checkout-v2", user("u1", { country: "de", tier: "pro" }))).toBe(true);
    expect(service.evaluate("checkout-v2", user("u1", { country: "FR", tier: "pro" }))).toBe(true);
    expect(service.evaluate("checkout-v2", user("u1", { country: "DE", tier: "free" }))).toBe(false);
    expect(service.evaluate("checkout-v2", user("u1", { tier: "pro" }))).toBe(false);
    expect(service.evaluate("checkout-v2", user("u1", { country: "DE" }))).toBe(false);
  });

  it("any matching rule enables the flag", () => {
    const service = new FeatureFlagService();
    service.defineFlag(
      flag({ rules: [{ countries: ["US"] }, { tiers: ["staff"] }] }),
    );
    expect(service.evaluate("checkout-v2", user("u1", { country: "US" }))).toBe(true);
    expect(service.evaluate("checkout-v2", user("u2", { tier: "staff" }))).toBe(true);
    expect(service.evaluate("checkout-v2", user("u3", { country: "CA" }))).toBe(false);
  });

  it("rollout 0% never enables and 100% always enables (when targeting passes)", () => {
    const service = new FeatureFlagService();
    service.defineFlag(flag({ key: "zero", rules: [{ rolloutPercent: 0 }] }));
    service.defineFlag(flag({ key: "full", rules: [{ rolloutPercent: 100 }] }));
    for (let i = 0; i < 20; i += 1) {
      expect(service.evaluate("zero", user(`u${i}`))).toBe(false);
      expect(service.evaluate("full", user(`u${i}`))).toBe(true);
    }
  });

  it("rollout assignment is consistent with bucketFor and stable across instances", () => {
    const make = () => {
      const service = new FeatureFlagService();
      service.defineFlag(flag({ rules: [{ rolloutPercent: 50 }] }));
      return service;
    };
    const a = make();
    const b = make();
    for (let i = 0; i < 30; i += 1) {
      const id = `user-${i}`;
      const expected = bucketFor("checkout-v2", id) < 50;
      expect(a.evaluate("checkout-v2", user(id))).toBe(expected);
      expect(b.evaluate("checkout-v2", user(id))).toBe(expected);
    }
  });

  it("changing the flag key changes assignment", () => {
    const service = new FeatureFlagService();
    service.defineFlag(flag({ key: "exp-a", rules: [{ rolloutPercent: 50 }] }));
    service.defineFlag(flag({ key: "exp-b", rules: [{ rolloutPercent: 50 }] }));
    const ids = Array.from({ length: 20 }, (_, i) => `u${i}`);
    const a = ids.filter((id) => service.evaluate("exp-a", user(id)));
    const b = ids.filter((id) => service.evaluate("exp-b", user(id)));
    expect(a).not.toEqual(b);
  });
});

describe("FeatureFlagService — lifecycle and validation", () => {
  it("defineFlag replaces an existing flag; removeFlag reports existence", () => {
    const service = new FeatureFlagService();
    service.defineFlag(flag());
    service.defineFlag(flag({ defaultValue: true }));
    expect(service.evaluate("checkout-v2", user("u1"))).toBe(true);
    expect(service.removeFlag("checkout-v2")).toBe(true);
    expect(service.removeFlag("checkout-v2")).toBe(false);
    expect(() => service.evaluate("checkout-v2", user("u1"))).toThrow(/unknown flag/);
  });

  it("throws for unknown flags and invalid users", () => {
    const service = new FeatureFlagService();
    service.defineFlag(flag());
    expect(() => service.evaluate("nope", user("u1"))).toThrow(/unknown flag/);
    expect(() => service.evaluate("checkout-v2", user(""))).toThrow(TypeError);
    expect(() => service.evaluate("checkout-v2", null as never)).toThrow(TypeError);
  });

  it("validates flag definitions", () => {
    const service = new FeatureFlagService();
    expect(() => service.defineFlag(flag({ key: " " }))).toThrow(TypeError);
    expect(() => service.defineFlag(flag({ enabled: 1 as never }))).toThrow(TypeError);
    expect(() => service.defineFlag(flag({ rules: null as never }))).toThrow(TypeError);
    expect(() => service.defineFlag(flag({ rules: [{ rolloutPercent: 101 }] }))).toThrow(RangeError);
    expect(() => service.defineFlag(flag({ rules: [{ rolloutPercent: -1 }] }))).toThrow(RangeError);
    expect(() => service.defineFlag(flag({ rules: [{ rolloutPercent: 12.5 }] }))).toThrow(RangeError);
    expect(() => service.defineFlag(flag({ rules: [{ allowUserIds: [1] as never }] }))).toThrow(TypeError);
  });

  it("stores a copy so later caller mutations do not leak in", () => {
    const service = new FeatureFlagService();
    const definition = flag({ rules: [{ allowUserIds: ["amy"] }] });
    service.defineFlag(definition);
    definition.rules[0]!.allowUserIds!.push("bob");
    expect(service.evaluate("checkout-v2", user("bob"))).toBe(false);
  });
});

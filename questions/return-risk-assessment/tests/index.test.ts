import { describe, expect, it } from "vitest";
import { assessBatch, assessReturnRisk, type RiskInput } from "../src/index.js";

const base: RiskInput = {
  orderValueCents: 1000,
  returnCount90: 0,
  daysSinceDelivery: 5,
  isFinalSale: false,
  tier: "standard",
};
const risk = (partial: Partial<RiskInput> = {}) => assessReturnRisk({ ...base, ...partial });

describe("scoring rules", () => {
  it("scores a clean return low with no reasons", () => {
    expect(risk()).toEqual({ score: 0, band: "low", reasons: [] });
  });

  it("adds 40 for final-sale items", () => {
    expect(risk({ isFinalSale: true })).toMatchObject({ score: 40, band: "medium" });
    expect(risk({ isFinalSale: true }).reasons).toContain("final_sale");
  });

  it("scores return frequency with inclusive thresholds", () => {
    expect(risk({ returnCount90: 2 }).score).toBe(0);
    expect(risk({ returnCount90: 3 })).toMatchObject({ score: 15 });
    expect(risk({ returnCount90: 4 }).score).toBe(15);
    expect(risk({ returnCount90: 5 })).toMatchObject({ score: 30 });
    expect(risk({ returnCount90: 50 }).score).toBe(30);
  });

  it("scores aging with >30 / >90 boundaries", () => {
    expect(risk({ daysSinceDelivery: 30 }).score).toBe(0);
    expect(risk({ daysSinceDelivery: 31 }).score).toBe(10);
    expect(risk({ daysSinceDelivery: 90 }).score).toBe(10);
    expect(risk({ daysSinceDelivery: 91 })).toMatchObject({ score: 20 });
  });

  it("adds 10 at exactly 50000 cents", () => {
    expect(risk({ orderValueCents: 49_999 }).score).toBe(0);
    expect(risk({ orderValueCents: 50_000 }).score).toBe(10);
  });

  it("subtracts 10 for premium tier, floored at 0, with no reason", () => {
    expect(risk({ tier: "premium" }).score).toBe(0);
    const result = risk({ returnCount90: 3, tier: "premium" });
    expect(result.score).toBe(5);
    expect(result.reasons).not.toContain("premium_customer");
  });

  it("clamps at 100 and bands at 30 / 60 inclusive", () => {
    const maxed = risk({
      isFinalSale: true,
      returnCount90: 9,
      daysSinceDelivery: 365,
      orderValueCents: 999_999,
    });
    expect(maxed.score).toBe(100);
    expect(maxed.band).toBe("high");

    expect(risk({ returnCount90: 5 }).band).toBe("medium"); // exactly 30
    expect(risk({ isFinalSale: true, daysSinceDelivery: 91 })).toMatchObject({
      score: 60,
      band: "high",
    });
    expect(risk({ isFinalSale: true, returnCount90: 3 })).toMatchObject({ score: 55, band: "medium" });
  });
});

describe("validation", () => {
  it("rejects negative, fractional, and NaN numbers", () => {
    expect(() => risk({ orderValueCents: -1 })).toThrow(RangeError);
    expect(() => risk({ returnCount90: 1.5 })).toThrow(RangeError);
    expect(() => risk({ daysSinceDelivery: Number.NaN })).toThrow(RangeError);
    expect(() => risk({ orderValueCents: Number.POSITIVE_INFINITY })).toThrow(RangeError);
  });

  it("rejects wrong types, unknown tiers, and unknown fields", () => {
    expect(() => assessReturnRisk({ ...base, isFinalSale: "yes" as never })).toThrow(TypeError);
    expect(() => assessReturnRisk({ ...base, tier: "gold" as never })).toThrow(RangeError);
    expect(() => assessReturnRisk({ ...base, extra: 1 } as never)).toThrow(TypeError);
    expect(() => assessReturnRisk(null as never)).toThrow(TypeError);
    expect(() => assessReturnRisk({} as never)).toThrow();
  });
});

describe("assessBatch", () => {
  it("isolates per-item errors and preserves input order", () => {
    const outcomes = assessBatch([
      base,
      { ...base, orderValueCents: -5 },
      { ...base, returnCount90: 5 },
      null as never,
      { ...base, tier: "gold" as never },
    ]);
    expect(outcomes.map((o) => [o.index, o.ok])).toEqual([
      [0, true],
      [1, false],
      [2, true],
      [3, false],
      [4, false],
    ]);
    expect(outcomes[0]).toMatchObject({ ok: true, assessment: { score: 0 } });
    expect(outcomes[1]).toMatchObject({ ok: false });
    if (!outcomes[1]!.ok) expect(typeof outcomes[1]!.error).toBe("string");
    expect(outcomes[2]).toMatchObject({ ok: true, assessment: { score: 30 } });
  });

  it("returns an empty array for empty input and rejects non-arrays", () => {
    expect(assessBatch([])).toEqual([]);
    expect(() => assessBatch("nope" as never)).toThrow(TypeError);
  });
});

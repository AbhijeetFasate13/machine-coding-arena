import { describe, expect, it } from "vitest";
import { ShippingCostService, type Tariff } from "../src/index.js";

const euTariff: Tariff = {
  region: "EU",
  fixedFeeCents: 300,
  tiers: [
    { upToGrams: 1000, perGramCents: 2 },
    { upToGrams: 5000, perGramCents: 1 },
    { upToGrams: Number.POSITIVE_INFINITY, perGramCents: 0 },
  ],
};

describe("ShippingCostService — pricing", () => {
  it("charges the fixed fee plus cumulative bracket pricing", () => {
    const service = new ShippingCostService();
    service.registerTariff(euTariff);
    expect(service.quote("EU", 500)).toBe(300 + 500 * 2);
    expect(service.quote("EU", 1000)).toBe(300 + 1000 * 2);
    expect(service.quote("EU", 1500)).toBe(300 + 1000 * 2 + 500 * 1);
    expect(service.quote("EU", 5000)).toBe(300 + 2000 + 4000);
    expect(service.quote("EU", 9000)).toBe(300 + 2000 + 4000);
  });

  it("validates weight and region", () => {
    const service = new ShippingCostService();
    service.registerTariff(euTariff);
    expect(() => service.quote("EU", 0)).toThrow(RangeError);
    expect(() => service.quote("EU", -10)).toThrow(RangeError);
    expect(() => service.quote("EU", 1.5)).toThrow(RangeError);
    expect(() => service.quote("", 100)).toThrow(TypeError);
    expect(() => service.quote("XX", 100)).toThrow(/unknown region/);
  });

  it("detects overflow beyond safe integers", () => {
    const service = new ShippingCostService();
    service.registerTariff({
      region: "BIG",
      fixedFeeCents: 0,
      tiers: [{ upToGrams: Number.POSITIVE_INFINITY, perGramCents: Number.MAX_SAFE_INTEGER }],
    });
    expect(() => service.quote("BIG", 2)).toThrow(RangeError);
  });
});

describe("ShippingCostService — registration", () => {
  it("rejects malformed tariffs", () => {
    const service = new ShippingCostService();
    const bad: unknown[] = [
      { region: "", tiers: euTariff.tiers, fixedFeeCents: 0 },
      { region: "EU", tiers: [], fixedFeeCents: 0 },
      { region: "EU", tiers: [{ upToGrams: 100, perGramCents: 1 }], fixedFeeCents: 0 }, // last not Infinity
      {
        region: "EU",
        tiers: [
          { upToGrams: 500, perGramCents: 1 },
          { upToGrams: 500, perGramCents: 1 },
          { upToGrams: Number.POSITIVE_INFINITY, perGramCents: 1 },
        ],
        fixedFeeCents: 0,
      },
      {
        region: "EU",
        tiers: [{ upToGrams: Number.POSITIVE_INFINITY, perGramCents: -1 }],
        fixedFeeCents: 0,
      },
      {
        region: "EU",
        tiers: [{ upToGrams: Number.POSITIVE_INFINITY, perGramCents: 1 }],
        fixedFeeCents: -5,
      },
    ];
    for (const tariff of bad) {
      expect(() => service.registerTariff(tariff as Tariff)).toThrow();
    }
    expect(service.listTariffs()).toEqual([]);
  });

  it("registration is atomic: a bad replacement keeps the old tariff", () => {
    const service = new ShippingCostService();
    service.registerTariff(euTariff);
    expect(() =>
      service.registerTariff({
        region: "EU",
        fixedFeeCents: 0,
        tiers: [{ upToGrams: 100, perGramCents: -1 }],
      } as Tariff),
    ).toThrow();
    expect(service.quote("EU", 500)).toBe(300 + 1000);
  });

  it("replaces an existing tariff for the same region", () => {
    const service = new ShippingCostService();
    service.registerTariff(euTariff);
    service.registerTariff({
      region: "EU",
      fixedFeeCents: 100,
      tiers: [{ upToGrams: Number.POSITIVE_INFINITY, perGramCents: 3 }],
    });
    expect(service.quote("EU", 100)).toBe(400);
    expect(service.listTariffs()).toHaveLength(1);
  });

  it("lists tariffs sorted by region as detached copies", () => {
    const service = new ShippingCostService();
    service.registerTariff({ ...euTariff, region: "US" });
    service.registerTariff(euTariff);
    const listed = service.listTariffs();
    expect(listed.map((t) => t.region)).toEqual(["EU", "US"]);

    listed[0]!.tiers[0]!.perGramCents = 999;
    listed[0]!.fixedFeeCents = 999;
    expect(service.quote("EU", 500)).toBe(1300);
  });

  it("copies tiers on registration so caller mutations do not leak in", () => {
    const service = new ShippingCostService();
    const tariff: Tariff = {
      region: "EU",
      fixedFeeCents: 0,
      tiers: [{ upToGrams: Number.POSITIVE_INFINITY, perGramCents: 2 }],
    };
    service.registerTariff(tariff);
    tariff.tiers[0]!.perGramCents = 100;
    expect(service.quote("EU", 10)).toBe(20);
  });
});

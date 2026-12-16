import { describe, expect, it } from "vitest";
import {
  CurrencyConverter,
  NoRouteError,
  type RateEntry,
} from "../src/index.js";

function capture(run: () => void): unknown {
  try {
    run();
    return undefined;
  } catch (error) {
    return error;
  }
}

function seeded(): CurrencyConverter {
  const converter = new CurrencyConverter();
  converter.setRates([
    { from: "USD", to: "EUR", rate: 0.9 },
    { from: "EUR", to: "GBP", rate: 0.8 },
    { from: "GBP", to: "JPY", rate: 190 },
  ]);
  return converter;
}

describe("CurrencyConverter — registration", () => {
  it("registers, overwrites, and removes directed rates", () => {
    const converter = new CurrencyConverter();

    expect(converter.getRate("USD", "EUR")).toBeUndefined();
    converter.setRate("USD", "EUR", 0.9);
    expect(converter.getRate("USD", "EUR")).toBe(0.9);

    converter.setRate("USD", "EUR", 0.95);
    expect(converter.getRate("USD", "EUR")).toBe(0.95);

    expect(converter.getRate("USD", "USD")).toBe(1);
    expect(converter.getRate("EUR", "USD")).toBeUndefined();

    expect(converter.removeRate("USD", "EUR")).toBe(true);
    expect(converter.removeRate("USD", "EUR")).toBe(false);
    expect(converter.removeRate("USD", "USD")).toBe(false);
    expect(converter.getRate("USD", "EUR")).toBeUndefined();
  });

  it("registers batches atomically and keeps the first error", () => {
    const converter = new CurrencyConverter();
    converter.setRate("USD", "EUR", 0.9);

    const failed = capture(() =>
      converter.setRates([
        { from: "EUR", to: "GBP", rate: 0.8 },
        { from: "GBP", to: "JPY", rate: -1 },
        { from: "JPY", to: "USD", rate: 1 },
      ]),
    );
    expect(failed).toBeInstanceOf(RangeError);
    expect(converter.getRate("EUR", "GBP")).toBeUndefined();
    expect(converter.getRate("GBP", "JPY")).toBeUndefined();
    expect(converter.getRate("USD", "EUR")).toBe(0.9);
    expect(converter.getRates()).toHaveLength(1);

    const ordered = capture(() =>
      converter.setRates([
        { from: "AAA", to: "BBB", rate: 1 },
        { from: "aaa", to: "CCC", rate: 1 },
        { from: "CCC", to: "DDD", rate: -1 },
      ]),
    );
    expect(ordered).toBeInstanceOf(TypeError);
    expect((ordered as Error).message).toBe("Invalid currency code: aaa");
    expect(converter.getRate("AAA", "BBB")).toBeUndefined();
  });

  it("lets the last entry of a duplicated pair win", () => {
    const converter = new CurrencyConverter();

    converter.setRates([
      { from: "USD", to: "EUR", rate: 0.9 },
      { from: "USD", to: "EUR", rate: 0.95 },
    ]);

    expect(converter.getRate("USD", "EUR")).toBe(0.95);
    expect(converter.getRates()).toEqual([
      { from: "USD", to: "EUR", rate: 0.95 },
    ]);
  });

  it("lists rates sorted by source then target without exposing state", () => {
    const converter = new CurrencyConverter();
    converter.setRates([
      { from: "GBP", to: "JPY", rate: 190 },
      { from: "USD", to: "EUR", rate: 0.9 },
      { from: "EUR", to: "GBP", rate: 0.8 },
    ]);

    const rates = converter.getRates();
    expect(rates).toEqual([
      { from: "EUR", to: "GBP", rate: 0.8 },
      { from: "GBP", to: "JPY", rate: 190 },
      { from: "USD", to: "EUR", rate: 0.9 },
    ]);

    rates[0].rate = 999;
    rates[1].from = "ZZZ";
    rates.pop();

    expect(converter.getRates()).toHaveLength(3);
    expect(converter.getRate("EUR", "GBP")).toBe(0.8);
    expect(converter.getRate("USD", "EUR")).toBe(0.9);
  });
});

describe("CurrencyConverter — convert", () => {
  it("converts with a direct rate, including zero and identity", () => {
    const converter = new CurrencyConverter();
    converter.setRate("USD", "EUR", 0.9123);

    expect(converter.convert(100, "USD", "EUR")).toBeCloseTo(91.23, 10);
    expect(converter.convert(0, "USD", "EUR")).toBe(0);
    expect(converter.convert(42, "USD", "USD")).toBe(42);
    expect(() => converter.convert(1, "EUR", "USD")).toThrow(NoRouteError);
  });

  it("uses exactly one intermediate currency when no direct rate exists", () => {
    const converter = seeded();

    expect(converter.convert(100, "USD", "GBP")).toBeCloseTo(72, 10);
    expect(converter.convert(50, "EUR", "JPY")).toBeCloseTo(7600, 10);
  });

  it("never synthesises a rate with two intermediate currencies", () => {
    const converter = seeded();

    expect(converter.findBestRoute("USD", "JPY")).toEqual([
      "USD",
      "EUR",
      "GBP",
      "JPY",
    ]);
    expect(() => converter.convert(100, "USD", "JPY")).toThrow(NoRouteError);
  });

  it("prefers a direct rate over a better one-hop route", () => {
    const converter = new CurrencyConverter();
    converter.setRates([
      { from: "USD", to: "GBP", rate: 0.8 },
      { from: "USD", to: "EUR", rate: 1 },
      { from: "EUR", to: "GBP", rate: 0.9 },
    ]);

    expect(converter.convert(100, "USD", "GBP")).toBeCloseTo(80, 10);
  });

  it("picks the best one-intermediate rate", () => {
    const converter = new CurrencyConverter();
    converter.setRates([
      { from: "USD", to: "EUR", rate: 2 },
      { from: "EUR", to: "GBP", rate: 3 },
      { from: "USD", to: "CHF", rate: 4 },
      { from: "CHF", to: "GBP", rate: 2 },
      { from: "USD", to: "AAA", rate: 1 },
      { from: "AAA", to: "GBP", rate: 1 },
    ]);

    expect(converter.convert(10, "USD", "GBP")).toBeCloseTo(80, 10);
  });

  it("throws NoRouteError when no usable path exists", () => {
    const converter = new CurrencyConverter();
    converter.setRate("USD", "EUR", 0.9);

    const error = capture(() => converter.convert(10, "USD", "GBP"));
    expect(error).toBeInstanceOf(NoRouteError);
    expect((error as Error).message).toBe("No conversion path from USD to GBP");

    expect(converter.findBestRoute("USD", "GBP")).toBeUndefined();
    expect(() => converter.convert(1, "AAA", "BBB")).toThrow(NoRouteError);
  });
});

describe("CurrencyConverter — routes", () => {
  it("returns direct routes and identity routes", () => {
    const converter = seeded();

    expect(converter.findBestRoute("USD", "EUR")).toEqual(["USD", "EUR"]);
    expect(converter.findBestRoute("USD", "USD")).toEqual(["USD"]);
    expect(converter.findBestRoute("JPY", "USD")).toBeUndefined();
  });

  it("prefers fewest hops, then the lexicographically smallest path", () => {
    const converter = new CurrencyConverter();
    converter.setRates([
      { from: "USD", to: "EUR", rate: 1 },
      { from: "USD", to: "CHF", rate: 1 },
      { from: "EUR", to: "GBP", rate: 1 },
      { from: "CHF", to: "GBP", rate: 1 },
      { from: "EUR", to: "JPY", rate: 1 },
      { from: "USD", to: "AAA", rate: 1 },
      { from: "AAA", to: "ZZZ", rate: 1 },
      { from: "USD", to: "ZZZ", rate: 1 },
    ]);

    expect(converter.findBestRoute("USD", "GBP")).toEqual([
      "USD",
      "CHF",
      "GBP",
    ]);
    expect(converter.findBestRoute("USD", "JPY")).toEqual([
      "USD",
      "EUR",
      "JPY",
    ]);
    expect(converter.findBestRoute("USD", "ZZZ")).toEqual(["USD", "ZZZ"]);
  });

  it("handles cycles without looping and converts through one hop", () => {
    const converter = new CurrencyConverter();
    converter.setRates([
      { from: "AAA", to: "BBB", rate: 2 },
      { from: "BBB", to: "AAA", rate: 0.5 },
      { from: "BBB", to: "CCC", rate: 3 },
      { from: "CCC", to: "BBB", rate: 0.25 },
    ]);

    expect(converter.findBestRoute("AAA", "CCC")).toEqual([
      "AAA",
      "BBB",
      "CCC",
    ]);
    expect(converter.findBestRoute("CCC", "AAA")).toEqual([
      "CCC",
      "BBB",
      "AAA",
    ]);
    expect(converter.findBestRoute("AAA", "AAA")).toEqual(["AAA"]);
    expect(converter.convert(10, "AAA", "CCC")).toBeCloseTo(60, 10);
    expect(converter.convert(10, "CCC", "AAA")).toBeCloseTo(1.25, 10);
  });
});

describe("CurrencyConverter — validation", () => {
  it("rejects malformed currency codes", () => {
    const converter = new CurrencyConverter();

    expect(() => converter.setRate("usd", "EUR", 1)).toThrow(
      /Invalid currency code: usd/,
    );
    expect(() => converter.setRate("US", "EUR", 1)).toThrow(TypeError);
    expect(() => converter.setRate("USD", "EURO", 1)).toThrow(TypeError);
    expect(() => converter.getRate("USD", "EU")).toThrow(TypeError);
    expect(() => converter.convert(1, "USD", "EU")).toThrow(TypeError);
    expect(() => converter.findBestRoute("usd", "EUR")).toThrow(TypeError);
    expect(() => converter.removeRate("US", "EUR")).toThrow(TypeError);
  });

  it("rejects invalid rates and identical pairs", () => {
    const converter = new CurrencyConverter();

    for (const rate of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => converter.setRate("USD", "EUR", rate)).toThrow(RangeError);
    }
    expect(() => converter.setRate("USD", "USD", 1)).toThrow(RangeError);
    expect(() =>
      converter.setRates([
        { from: "EUR", to: "GBP", rate: 0.8 },
        { from: "GBP", to: "GBP", rate: 1 },
      ]),
    ).toThrow(RangeError);
    expect(converter.getRates()).toEqual([]);
  });

  it("rejects invalid amounts", () => {
    const converter = new CurrencyConverter();
    converter.setRate("USD", "EUR", 0.9);

    for (const amount of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => converter.convert(amount, "USD", "EUR")).toThrow(RangeError);
    }
    expect(() =>
      converter.convert("10" as unknown as number, "USD", "EUR"),
    ).toThrow(RangeError);
  });

  it("rejects a non-array batch", () => {
    const converter = new CurrencyConverter();
    const entries = { from: "USD", to: "EUR", rate: 1 } as unknown as RateEntry[];

    expect(() => converter.setRates(entries)).toThrow(TypeError);
  });
});

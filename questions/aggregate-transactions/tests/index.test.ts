import { describe, expect, it } from "vitest";
import { aggregateTransactions, splitReceivable } from "../src/index.js";

const tx = (id: string, merchantId: string, settlementDate: string, amountCents: number) => ({
  id,
  merchantId,
  settlementDate,
  amountCents,
});

describe("aggregateTransactions", () => {
  it("groups by merchant and settlement date with sorted ids", () => {
    const result = aggregateTransactions([
      tx("t2", "m1", "2024-01-02", 200),
      tx("t1", "m1", "2024-01-02", 100),
      tx("t3", "m1", "2024-01-01", 50),
      tx("t4", "m2", "2024-01-01", 70),
    ]);
    expect(result).toEqual([
      { merchantId: "m1", settlementDate: "2024-01-01", grossCents: 50, transactionIds: ["t3"] },
      { merchantId: "m1", settlementDate: "2024-01-02", grossCents: 300, transactionIds: ["t1", "t2"] },
      { merchantId: "m2", settlementDate: "2024-01-01", grossCents: 70, transactionIds: ["t4"] },
    ]);
  });

  it("returns an empty array for no transactions", () => {
    expect(aggregateTransactions([])).toEqual([]);
  });

  it("rejects duplicate transaction ids", () => {
    expect(() =>
      aggregateTransactions([tx("t1", "m1", "2024-01-01", 100), tx("t1", "m2", "2024-01-01", 100)]),
    ).toThrow(RangeError);
  });

  it("validates amounts and ids", () => {
    expect(() => aggregateTransactions([tx("t1", "m1", "2024-01-01", 0)])).toThrow(RangeError);
    expect(() => aggregateTransactions([tx("t1", "m1", "2024-01-01", -5)])).toThrow(RangeError);
    expect(() => aggregateTransactions([tx("t1", "m1", "2024-01-01", 1.5)])).toThrow(RangeError);
    expect(() => aggregateTransactions([tx("", "m1", "2024-01-01", 100)])).toThrow(TypeError);
    expect(() => aggregateTransactions([tx("t1", " ", "2024-01-01", 100)])).toThrow(TypeError);
  });

  it("validates settlement dates as real calendar dates", () => {
    expect(() => aggregateTransactions([tx("t1", "m1", "2024-02-30", 100)])).toThrow(RangeError);
    expect(() => aggregateTransactions([tx("t1", "m1", "01/01/2024", 100)])).toThrow(TypeError);
    expect(() => aggregateTransactions([tx("t1", "m1", "2024-1-1", 100)])).toThrow(TypeError);
  });

  it("detects gross overflow beyond safe integers", () => {
    expect(() =>
      aggregateTransactions([
        tx("t1", "m1", "2024-01-01", Number.MAX_SAFE_INTEGER),
        tx("t2", "m1", "2024-01-01", 1),
      ]),
    ).toThrow(RangeError);
  });
});

describe("splitReceivable", () => {
  it("applies fixed and percent rules and gives the remainder to the merchant", () => {
    const result = splitReceivable(10_000, [
      { contractId: "c-fixed", kind: "fixed", amountCents: 1000 },
      { contractId: "a-percent", kind: "percent", percent: 25 },
    ]);
    expect(result.lines).toEqual([
      { contractId: "a-percent", amountCents: 2500 },
      { contractId: "c-fixed", amountCents: 1000 },
    ]);
    expect(result.merchantCents).toBe(6500);
    expect(result.totalCents).toBe(10_000);
  });

  it("floors percent allocations and never loses a cent", () => {
    const result = splitReceivable(101, [{ contractId: "c1", kind: "percent", percent: 50 }]);
    expect(result.lines).toEqual([{ contractId: "c1", amountCents: 50 }]);
    expect(result.merchantCents).toBe(51);
  });

  it("handles zero amount and empty rules", () => {
    expect(splitReceivable(0, [])).toEqual({ lines: [], merchantCents: 0, totalCents: 0 });
    expect(splitReceivable(500, []).merchantCents).toBe(500);
  });

  it("rejects over-allocation", () => {
    expect(() =>
      splitReceivable(100, [
        { contractId: "c1", kind: "fixed", amountCents: 80 },
        { contractId: "c2", kind: "percent", percent: 50 },
      ]),
    ).toThrow(RangeError);
    expect(() =>
      splitReceivable(1000, [
        { contractId: "c1", kind: "percent", percent: 60 },
        { contractId: "c2", kind: "percent", percent: 50 },
      ]),
    ).toThrow(RangeError);
  });

  it("validates rules", () => {
    expect(() => splitReceivable(-1, [])).toThrow(RangeError);
    expect(() => splitReceivable(100.5, [])).toThrow(RangeError);
    expect(() =>
      splitReceivable(100, [
        { contractId: "c1", kind: "fixed", amountCents: 10 },
        { contractId: "c1", kind: "fixed", amountCents: 10 },
      ]),
    ).toThrow(RangeError);
    expect(() => splitReceivable(100, [{ contractId: "c1", kind: "percent", percent: 101 }])).toThrow(RangeError);
    expect(() => splitReceivable(100, [{ contractId: "c1", kind: "percent", percent: 33.3 }])).toThrow(RangeError);
    expect(() => splitReceivable(100, [{ contractId: "", kind: "fixed", amountCents: 1 }])).toThrow(TypeError);
  });

  it("returns lines sorted by contract id regardless of rule order", () => {
    const result = splitReceivable(1000, [
      { contractId: "zeta", kind: "percent", percent: 10 },
      { contractId: "alpha", kind: "percent", percent: 10 },
    ]);
    expect(result.lines.map((l) => l.contractId)).toEqual(["alpha", "zeta"]);
  });
});

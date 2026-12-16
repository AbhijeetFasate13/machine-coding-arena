import { describe, expect, it } from "vitest";
import {
  evaluateLines,
  evaluateReturn,
  ParseError,
  parseJsonSubset,
} from "../src/index.js";

describe("parseJsonSubset — valid inputs", () => {
  it("parses scalars", () => {
    expect(parseJsonSubset("42")).toBe(42);
    expect(parseJsonSubset("-0.5e2")).toBe(-50);
    expect(parseJsonSubset('"hi"')).toBe("hi");
    expect(parseJsonSubset("true")).toBe(true);
    expect(parseJsonSubset("false")).toBe(false);
    expect(parseJsonSubset("null")).toBeNull();
  });

  it("parses nested structures with whitespace", () => {
    expect(parseJsonSubset(' { "a" : [1, {"b": null}], "c": {} } ')).toEqual({
      a: [1, { b: null }],
      c: {},
    });
  });

  it("handles string escapes including \\u", () => {
    expect(parseJsonSubset('"a\\n\\t\\"q\\" \\\\ \\/ \\b\\f\\r"')).toBe('a\n\t"q" \\ / \b\f\r');
    expect(parseJsonSubset('"\\u0041\\u00e9"')).toBe("Aé");
    expect(parseJsonSubset('"\\ud83d\\ude00"')).toBe("\u{1F600}");
  });

  it("parses the full number grammar", () => {
    expect(parseJsonSubset("0")).toBe(0);
    expect(parseJsonSubset("-123")).toBe(-123);
    expect(parseJsonSubset("1.25")).toBe(1.25);
    expect(parseJsonSubset("6.02e23")).toBe(6.02e23);
    expect(parseJsonSubset("1E-3")).toBe(0.001);
  });
});

describe("parseJsonSubset — invalid inputs", () => {
  it.each([
    "",
    "   ",
    "{'a': 1}", // single quotes
    '{"a": 1,}', // trailing comma
    "[1, 2,]", // trailing comma
    '{"a": 1} garbage', // trailing characters
    '{"a": 1, "a": 2}', // duplicate key
    "{a: 1}", // unquoted key
    "01", // leading zero
    ".5", // leading dot
    "1.", // trailing dot
    "1e", // incomplete exponent
    "+1", // leading plus
    "NaN",
    "Infinity",
    "-Infinity",
    "// comment\n1",
    '"unterminated',
    '"bad \\x escape"',
    '"bad \\u12 escape"',
    '"raw\ttab"', // unescaped control char (actual tab)
    "[1 2]",
    '{"a" 1}',
    "tru",
    "nul",
    "[",
    "{",
  ])("rejects %j", (input) => {
    expect(() => parseJsonSubset(input)).toThrow(ParseError);
  });

  it("rejects non-string input with TypeError", () => {
    expect(() => parseJsonSubset(42 as never)).toThrow(TypeError);
  });
});

const valid = {
  orderId: "order-1",
  amountCents: 5000,
  daysSinceDelivery: 10,
  finalSale: false,
  returnCount90: 0,
};

describe("evaluateReturn — policy order and scoring", () => {
  it("approves a clean return with score 0", () => {
    expect(evaluateReturn(valid)).toEqual({ status: "approved", score: 0 });
  });

  it("rejects final-sale before any other rule", () => {
    expect(evaluateReturn({ ...valid, finalSale: true, daysSinceDelivery: 500, returnCount90: 9 })).toMatchObject({
      status: "rejected",
      reason: "final_sale",
    });
  });

  it("rejects too-late returns (>90 days) before the risk rule", () => {
    expect(evaluateReturn({ ...valid, daysSinceDelivery: 91 })).toMatchObject({
      status: "rejected",
      reason: "too_late",
    });
    // Exactly 90 days is not too late.
    expect(evaluateReturn({ ...valid, daysSinceDelivery: 90 }).status).toBe("approved");
  });

  it("scores returns capped at 45, aging +20, high value +10", () => {
    // 3 returns (45) + aging (20) = 65 -> risk_score
    expect(evaluateReturn({ ...valid, returnCount90: 3, daysSinceDelivery: 31 })).toMatchObject({
      status: "rejected",
      reason: "risk_score",
      score: 65,
    });
    // 10 returns still caps at 45.
    expect(evaluateReturn({ ...valid, returnCount90: 10 })).toMatchObject({ status: "approved", score: 45 });
    // High value alone.
    expect(evaluateReturn({ ...valid, amountCents: 100_000 })).toEqual({ status: "approved", score: 10 });
    expect(evaluateReturn({ ...valid, amountCents: 99_999 })).toEqual({ status: "approved", score: 0 });
    // Exactly 60 is rejected.
    expect(evaluateReturn({ ...valid, returnCount90: 3, daysSinceDelivery: 31, tier: undefined } as never)).toMatchObject({
      status: "error",
    });
    expect(evaluateReturn({ ...valid, returnCount90: 2, daysSinceDelivery: 31, amountCents: 100_000 })).toMatchObject({
      status: "rejected",
      reason: "risk_score",
      score: 60,
    });
  });

  it("returns an error decision (not a throw) for invalid shapes", () => {
    for (const input of [
      null,
      [],
      {},
      { ...valid, amountCents: 0 },
      { ...valid, amountCents: -1 },
      { ...valid, amountCents: 1.5 },
      { ...valid, daysSinceDelivery: -1 },
      { ...valid, finalSale: "no" },
      { ...valid, orderId: "" },
      { ...valid, extra: 1 },
      { orderId: "x", amountCents: 1, daysSinceDelivery: 1, finalSale: false }, // missing field
    ]) {
      const decision = evaluateReturn(input as never);
      expect(decision.status, JSON.stringify(input)).toBe("error");
    }
  });
});

describe("evaluateLines", () => {
  it("isolates per-line parse and validation errors", () => {
    const lines = [
      JSON.stringify(valid),
      "{not json",
      JSON.stringify({ ...valid, finalSale: true }),
      JSON.stringify({ ...valid, amountCents: -1 }),
      JSON.stringify({ ...valid, returnCount90: 4, daysSinceDelivery: 40 }),
    ];
    const decisions = evaluateLines(lines);
    expect(decisions.map((d) => d.status)).toEqual([
      "approved",
      "error",
      "rejected",
      "error",
      "rejected",
    ]);
    expect(decisions[2]).toMatchObject({ reason: "final_sale" });
    expect(decisions[4]).toMatchObject({ reason: "risk_score" });
  });

  it("handles an empty batch", () => {
    expect(evaluateLines([])).toEqual([]);
  });
});

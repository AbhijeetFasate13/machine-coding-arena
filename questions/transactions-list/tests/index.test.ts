import { describe, expect, it } from "vitest";
import {
  TransactionsListModel,
  type Transaction,
  type TransactionFilter,
} from "../src/index.js";

function makeTransactions(): Transaction[] {
  return [
    {
      id: "b",
      type: "credit",
      amountCents: 5000,
      timestamp: 200,
      description: "Refund",
    },
    {
      id: "d",
      type: "debit",
      amountCents: 300,
      timestamp: 300,
      description: "Fee",
    },
    {
      id: "a",
      type: "debit",
      amountCents: 1200,
      timestamp: 200,
      description: "Coffee",
    },
    {
      id: "c",
      type: "credit",
      amountCents: 2500,
      timestamp: 100,
      description: "Sale",
    },
  ];
}

function ids(transactions: Transaction[]): string[] {
  return transactions.map((transaction) => transaction.id);
}

function makeModel(): TransactionsListModel {
  return new TransactionsListModel(makeTransactions());
}

describe("TransactionsListModel — ordering", () => {
  it("sorts by timestamp and then by id", () => {
    const model = makeModel();

    expect(ids(model.getVisibleTransactions())).toEqual(["c", "a", "b", "d"]);
    expect(model.getSnapshot().transactions.map((tx) => tx.id)).toEqual([
      "c",
      "a",
      "b",
      "d",
    ]);
  });

  it("starts empty with zero totals", () => {
    const model = new TransactionsListModel();

    expect(model.getFilter()).toBe("all");
    expect(model.getVisibleTransactions()).toEqual([]);
    expect(model.getSummary()).toEqual({
      count: 0,
      creditCents: 0,
      debitCents: 0,
      netCents: 0,
    });
    expect(model.getSnapshot()).toEqual({
      filter: "all",
      transactions: [],
      summary: {
        count: 0,
        creditCents: 0,
        debitCents: 0,
        netCents: 0,
      },
    });
  });
});

describe("TransactionsListModel — filtering and summaries", () => {
  it("filters credits and debits and summarizes only visible rows", () => {
    const model = makeModel();

    model.setFilter("credit");
    expect(ids(model.getVisibleTransactions())).toEqual(["c", "b"]);
    expect(model.getSummary()).toEqual({
      count: 2,
      creditCents: 7500,
      debitCents: 0,
      netCents: 7500,
    });

    model.setFilter("debit");
    expect(ids(model.getVisibleTransactions())).toEqual(["a", "d"]);
    expect(model.getSummary()).toEqual({
      count: 2,
      creditCents: 0,
      debitCents: 1500,
      netCents: -1500,
    });

    model.setFilter("all");
    expect(ids(model.getVisibleTransactions())).toEqual(["c", "a", "b", "d"]);
    expect(model.getSummary()).toEqual({
      count: 4,
      creditCents: 7500,
      debitCents: 1500,
      netCents: 6000,
    });
  });

  it("keeps the current filter when data is replaced", () => {
    const model = makeModel();
    model.setFilter("debit");

    model.replaceTransactions([
      {
        id: "x",
        type: "debit",
        amountCents: 700,
        timestamp: 10,
        description: "ATM",
      },
      {
        id: "y",
        type: "credit",
        amountCents: 1000,
        timestamp: 20,
        description: "Payroll",
      },
    ]);

    expect(model.getFilter()).toBe("debit");
    expect(ids(model.getVisibleTransactions())).toEqual(["x"]);
    expect(model.getSummary()).toEqual({
      count: 1,
      creditCents: 0,
      debitCents: 700,
      netCents: -700,
    });

    model.setFilter("credit");
    expect(ids(model.getVisibleTransactions())).toEqual(["y"]);
  });

  it("keeps the filter when replaced with an empty list", () => {
    const model = makeModel();
    model.setFilter("credit");

    model.replaceTransactions([]);

    expect(model.getFilter()).toBe("credit");
    expect(model.getVisibleTransactions()).toEqual([]);
    expect(model.getSummary()).toEqual({
      count: 0,
      creditCents: 0,
      debitCents: 0,
      netCents: 0,
    });
  });
});

describe("TransactionsListModel — isolation of inputs and outputs", () => {
  it("does not mutate or retain the input array", () => {
    const input = makeTransactions();
    const originalOrder = ids(input);
    const model = new TransactionsListModel(input);

    expect(ids(input)).toEqual(originalOrder);

    input.reverse();
    input[0]!.amountCents = 999_999;
    input.push({
      id: "z",
      type: "credit",
      amountCents: 1,
      timestamp: 0,
      description: "Late",
    });

    expect(ids(model.getVisibleTransactions())).toEqual(["c", "a", "b", "d"]);
    expect(model.getSummary()).toEqual({
      count: 4,
      creditCents: 7500,
      debitCents: 1500,
      netCents: 6000,
    });
  });

  it("returns visible transactions that cannot mutate the model", () => {
    const model = makeModel();

    const visible = model.getVisibleTransactions();
    visible[0]!.amountCents = 1;
    visible[0]!.description = "Tampered";
    visible.length = 0;

    expect(ids(model.getVisibleTransactions())).toEqual(["c", "a", "b", "d"]);
    expect(model.getVisibleTransactions()[0]?.amountCents).toBe(2500);
    expect(model.getSummary().creditCents).toBe(7500);
  });

  it("returns snapshots that cannot mutate the model", () => {
    const model = makeModel();

    const snapshot = model.getSnapshot();
    snapshot.filter = "debit";
    snapshot.transactions[0]!.amountCents = 1;
    snapshot.transactions.length = 0;
    snapshot.summary.count = 99;
    snapshot.summary.creditCents = 1;

    expect(model.getFilter()).toBe("all");
    expect(ids(model.getVisibleTransactions())).toEqual(["c", "a", "b", "d"]);
    expect(model.getSummary()).toEqual({
      count: 4,
      creditCents: 7500,
      debitCents: 1500,
      netCents: 6000,
    });
  });
});

describe("TransactionsListModel — validation", () => {
  it("rejects invalid filters without changing the current one", () => {
    const model = makeModel();
    model.setFilter("credit");

    expect(() => model.setFilter("pending" as TransactionFilter)).toThrow(
      RangeError,
    );
    expect(model.getFilter()).toBe("credit");

    expect(() => model.setFilter(1 as unknown as TransactionFilter)).toThrow(
      TypeError,
    );
    expect(model.getFilter()).toBe("credit");
  });

  it("rejects duplicate ids atomically", () => {
    const model = makeModel();
    model.setFilter("debit");
    const duplicate = makeTransactions()[0]!;

    expect(() => model.replaceTransactions([duplicate, { ...duplicate }])).toThrow(
      RangeError,
    );

    expect(model.getFilter()).toBe("debit");
    expect(ids(model.getVisibleTransactions())).toEqual(["a", "d"]);
  });

  it("rejects invalid transaction data atomically", () => {
    const model = makeModel();
    const base = makeTransactions()[0]!;

    const cases: Array<[string, unknown, "TypeError" | "RangeError"]> = [
      ["non-array", null, "TypeError"],
      ["null entry", [null], "TypeError"],
      ["empty id", [{ ...base, id: "" }], "TypeError"],
      ["non-string id", [{ ...base, id: 7 }], "TypeError"],
      ["unknown type", [{ ...base, type: "transfer" }], "RangeError"],
      ["zero amount", [{ ...base, amountCents: 0 }], "RangeError"],
      ["negative amount", [{ ...base, amountCents: -1 }], "RangeError"],
      ["fractional amount", [{ ...base, amountCents: 10.5 }], "RangeError"],
      ["NaN amount", [{ ...base, amountCents: Number.NaN }], "RangeError"],
      ["negative timestamp", [{ ...base, timestamp: -1 }], "RangeError"],
      ["fractional timestamp", [{ ...base, timestamp: 1.5 }], "RangeError"],
      ["non-string description", [{ ...base, description: 7 }], "TypeError"],
    ];

    for (const [label, value, errorName] of cases) {
      const errorType = errorName === "TypeError" ? TypeError : RangeError;
      expect(
        () => model.replaceTransactions(value as Transaction[]),
        label,
      ).toThrow(errorType);
    }

    expect(model.getFilter()).toBe("all");
    expect(ids(model.getVisibleTransactions())).toEqual(["c", "a", "b", "d"]);
  });

  it("validates transactions supplied to the constructor", () => {
    const base = makeTransactions()[0]!;

    expect(
      () => new TransactionsListModel([{ ...base, amountCents: 0 }]),
    ).toThrow(RangeError);
    expect(
      () => new TransactionsListModel([base, { ...base }]),
    ).toThrow(RangeError);
  });
});

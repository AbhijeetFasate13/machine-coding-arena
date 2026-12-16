import { describe, expect, it } from "vitest";
import {
  BankingLedger,
  LedgerError,
  type LedgerErrorCode,
  type SchedulePaymentInput,
} from "../src/index.js";

function createClock(start = 0) {
  let current = start;
  return {
    now: () => current,
    set(ms: number) {
      current = ms;
    },
    advance(ms: number) {
      current += ms;
    },
  };
}

function codeOf(fn: () => unknown): LedgerErrorCode {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(LedgerError);
    return (error as LedgerError).code;
  }
  throw new Error("expected the call to throw a LedgerError");
}

function payment(overrides: Partial<SchedulePaymentInput> = {}): SchedulePaymentInput {
  return {
    id: "pay-1",
    from: "alice",
    to: "bob",
    amountCents: 100,
    dueAt: 1000,
    ...overrides,
  };
}

function setup() {
  const clock = createClock();
  let counter = 0;
  const ledger = new BankingLedger({
    now: clock.now,
    nextId: () => `entry-${(counter += 1)}`,
  });
  ledger.createAccount("Alice", "alice");
  ledger.createAccount("Bob", "bob");
  ledger.createAccount("Carol", "carol");
  ledger.deposit("alice", 1000);
  return { clock, ledger };
}

describe("BankingLedger — accounts and deposits", () => {
  it("creates accounts with injected ids and tracks deposits", () => {
    const clock = createClock(100);
    let counter = 0;
    const ledger = new BankingLedger({
      now: clock.now,
      nextId: () => `id-${(counter += 1)}`,
    });

    const account = ledger.createAccount("  Ada Lovelace  ");
    expect(account).toMatchObject({
      id: "id-1",
      owner: "Ada Lovelace",
      createdAt: 100,
      status: "open",
      mergedInto: null,
      balanceCents: 0,
    });

    const entry = ledger.deposit("id-1", 2500);
    expect(entry).toMatchObject({
      id: "id-2",
      accountId: "id-1",
      kind: "deposit",
      amountCents: 2500,
      at: 100,
    });
    expect(ledger.getAccount("id-1").balanceCents).toBe(2500);
  });

  it("rejects duplicate account ids and invalid input", () => {
    const { ledger } = setup();

    expect(codeOf(() => ledger.createAccount("Alice", "alice"))).toBe("CONFLICT");
    expect(codeOf(() => ledger.createAccount("   "))).toBe("INVALID_INPUT");
    expect(codeOf(() => ledger.deposit("alice", 0))).toBe("INVALID_AMOUNT");
    expect(codeOf(() => ledger.deposit("alice", -5))).toBe("INVALID_AMOUNT");
    expect(codeOf(() => ledger.deposit("alice", 1.5))).toBe("INVALID_AMOUNT");
    expect(codeOf(() => ledger.deposit("nobody", 10))).toBe("UNKNOWN_ACCOUNT");
  });

  it("rebuilds historical balances from the append-only ledger", () => {
    const { clock, ledger } = setup();
    // setup deposited 1000 at t=0.

    clock.set(100);
    ledger.deposit("alice", 500);
    clock.set(200);
    ledger.transferBatch([{ from: "alice", to: "bob", amountCents: 300 }]);

    expect(ledger.balanceAt("alice", -1)).toBe(0);
    expect(ledger.balanceAt("alice", 0)).toBe(1000);
    expect(ledger.balanceAt("alice", 99)).toBe(1000);
    expect(ledger.balanceAt("alice", 100)).toBe(1500);
    expect(ledger.balanceAt("alice", 199)).toBe(1500);
    expect(ledger.balanceAt("alice", 200)).toBe(1200);
    expect(ledger.balanceAt("bob", 199)).toBe(0);
    expect(ledger.balanceAt("bob", 200)).toBe(300);

    expect(codeOf(() => ledger.balanceAt("nobody", 0))).toBe("UNKNOWN_ACCOUNT");
    expect(codeOf(() => ledger.balanceAt("alice", 1.5))).toBe("INVALID_TIME");
  });
});

describe("BankingLedger — transfer batches", () => {
  it("applies every transfer in a batch and returns receipts", () => {
    const { clock, ledger } = setup();
    clock.set(50);

    const receipts = ledger.transferBatch([
      { from: "alice", to: "bob", amountCents: 100 },
      { from: "alice", to: "carol", amountCents: 200 },
      { from: "bob", to: "carol", amountCents: 50 },
    ]);

    expect(receipts).toEqual([
      { from: "alice", to: "bob", amountCents: 100, at: 50 },
      { from: "alice", to: "carol", amountCents: 200, at: 50 },
      { from: "bob", to: "carol", amountCents: 50, at: 50 },
    ]);
    expect(ledger.getAccount("alice").balanceCents).toBe(700);
    expect(ledger.getAccount("bob").balanceCents).toBe(50);
    expect(ledger.getAccount("carol").balanceCents).toBe(250);
  });

  it("is atomic: one bad transfer leaves the whole batch unapplied", () => {
    const { clock, ledger } = setup();
    clock.set(50);

    expect(
      codeOf(() =>
        ledger.transferBatch([
          { from: "alice", to: "bob", amountCents: 900 },
          { from: "bob", to: "carol", amountCents: 400 },
          { from: "alice", to: "carol", amountCents: 500 },
        ]),
      ),
    ).toBe("INSUFFICIENT_FUNDS");

    expect(ledger.getAccount("alice").balanceCents).toBe(1000);
    expect(ledger.getAccount("bob").balanceCents).toBe(0);
    expect(ledger.getAccount("carol").balanceCents).toBe(0);
    expect(ledger.balanceAt("alice", 50)).toBe(1000);
    expect(ledger.spendingRanking({ from: 0, to: 100 })).toEqual([]);
  });

  it("rejects invalid batch entries before applying anything", () => {
    const { ledger } = setup();

    expect(ledger.transferBatch([])).toEqual([]);

    expect(
      codeOf(() => ledger.transferBatch([{ from: "alice", to: "alice", amountCents: 10 }])),
    ).toBe("INVALID_INPUT");
    expect(
      codeOf(() => ledger.transferBatch([{ from: "alice", to: "bob", amountCents: 0 }])),
    ).toBe("INVALID_AMOUNT");
    expect(
      codeOf(() => ledger.transferBatch([{ from: "alice", to: "nobody", amountCents: 10 }])),
    ).toBe("UNKNOWN_ACCOUNT");

    expect(ledger.getAccount("alice").balanceCents).toBe(1000);
  });
});

describe("BankingLedger — scheduled payments", () => {
  it("pays exactly at the due boundary and not before", () => {
    const { clock, ledger } = setup();
    ledger.schedulePayment(payment({ dueAt: 2000 }));

    expect(ledger.processDue(1999)).toEqual([]);
    expect(ledger.getScheduledPayment("pay-1")?.status).toBe("pending");

    clock.set(2000);
    expect(ledger.processDue()).toEqual([
      { id: "pay-1", status: "paid", amountCents: 100 },
    ]);
    expect(ledger.getScheduledPayment("pay-1")).toMatchObject({
      status: "paid",
      paidAt: 2000,
    });
    expect(ledger.getAccount("alice").balanceCents).toBe(900);
    expect(ledger.getAccount("bob").balanceCents).toBe(100);
  });

  it("processes due payments in dueAt then id order", () => {
    const { ledger } = setup();
    ledger.schedulePayment(payment({ id: "pay-z", amountCents: 400, dueAt: 500 }));
    ledger.schedulePayment(payment({ id: "pay-a", amountCents: 400, dueAt: 1000 }));
    ledger.schedulePayment(payment({ id: "pay-b", amountCents: 400, dueAt: 500 }));

    expect(ledger.processDue(1000)).toEqual([
      { id: "pay-b", status: "paid", amountCents: 400 },
      { id: "pay-z", status: "paid", amountCents: 400 },
      { id: "pay-a", status: "insufficient-funds", amountCents: 400 },
    ]);
    expect(ledger.getAccount("alice").balanceCents).toBe(200);
    expect(ledger.getScheduledPayment("pay-a")?.status).toBe("pending");
  });

  it("leaves an underfunded payment pending and pays it after a deposit", () => {
    const { clock, ledger } = setup();
    ledger.schedulePayment(payment({ amountCents: 1500, dueAt: 100 }));

    expect(ledger.processDue(100)).toEqual([
      { id: "pay-1", status: "insufficient-funds", amountCents: 1500 },
    ]);
    expect(ledger.getAccount("alice").balanceCents).toBe(1000);

    ledger.deposit("alice", 600);
    clock.set(200);
    expect(ledger.processDue(200)).toEqual([
      { id: "pay-1", status: "paid", amountCents: 1500 },
    ]);
    expect(ledger.getAccount("alice").balanceCents).toBe(100);
    expect(ledger.getAccount("bob").balanceCents).toBe(1500);
  });

  it("is idempotent per payment id", () => {
    const { clock, ledger } = setup();
    ledger.schedulePayment(payment({ dueAt: 100 }));

    clock.set(10);
    const replay = ledger.schedulePayment(payment({ dueAt: 100 }));
    expect(replay).toMatchObject({ id: "pay-1", status: "pending" });

    expect(
      codeOf(() => ledger.schedulePayment(payment({ dueAt: 100, amountCents: 101 }))),
    ).toBe("CONFLICT");

    clock.set(100);
    expect(ledger.processDue(100)).toHaveLength(1);
    expect(ledger.processDue(200)).toEqual([]);
    expect(ledger.getAccount("alice").balanceCents).toBe(900);

    expect(ledger.schedulePayment(payment({ dueAt: 100 }))).toMatchObject({
      status: "paid",
      paidAt: 100,
    });
  });

  it("validates payment payloads", () => {
    const { ledger } = setup();

    expect(codeOf(() => ledger.schedulePayment(payment({ amountCents: 0 })))).toBe(
      "INVALID_AMOUNT",
    );
    expect(codeOf(() => ledger.schedulePayment(payment({ dueAt: 1.5 })))).toBe("INVALID_TIME");
    expect(codeOf(() => ledger.schedulePayment(payment({ id: "" })))).toBe("INVALID_INPUT");
    expect(codeOf(() => ledger.schedulePayment(payment({ to: "alice" })))).toBe("INVALID_INPUT");
    expect(codeOf(() => ledger.schedulePayment(payment({ from: "nobody" })))).toBe(
      "UNKNOWN_ACCOUNT",
    );
  });
});

describe("BankingLedger — rankings and merges", () => {
  it("ranks spending in an inclusive period with a deterministic tie-break", () => {
    const { clock, ledger } = setup();
    ledger.createAccount("Dave", "dave");
    ledger.createAccount("Erin", "erin");
    ledger.deposit("dave", 500);
    ledger.deposit("erin", 500);

    clock.set(100);
    ledger.transferBatch([{ from: "alice", to: "bob", amountCents: 100 }]);
    clock.set(200);
    ledger.transferBatch([
      { from: "alice", to: "carol", amountCents: 50 },
      { from: "dave", to: "bob", amountCents: 100 },
    ]);
    clock.set(300);
    ledger.transferBatch([
      { from: "alice", to: "bob", amountCents: 25 },
      { from: "erin", to: "bob", amountCents: 25 },
    ]);

    expect(ledger.spendingRanking({ from: 0, to: 1000 })).toEqual([
      { accountId: "alice", totalCents: 175, rank: 1 },
      { accountId: "dave", totalCents: 100, rank: 2 },
      { accountId: "erin", totalCents: 25, rank: 3 },
    ]);
    expect(ledger.spendingRanking({ from: 200, to: 200 })).toEqual([
      { accountId: "dave", totalCents: 100, rank: 1 },
      { accountId: "alice", totalCents: 50, rank: 2 },
    ]);
    expect(ledger.spendingRanking({ from: 300, to: 300 })).toEqual([
      { accountId: "alice", totalCents: 25, rank: 1 },
      { accountId: "erin", totalCents: 25, rank: 2 },
    ]);
    expect(ledger.spendingRanking({ from: 400, to: 500 })).toEqual([]);

    expect(codeOf(() => ledger.spendingRanking({ from: 10, to: 5 }))).toBe("INVALID_TIME");
    expect(codeOf(() => ledger.spendingRanking({ from: 0, to: 1.5 }))).toBe("INVALID_TIME");
  });

  it("merges accounts, moves the balance, and preserves both histories", () => {
    const { clock, ledger } = setup();
    clock.set(100);
    ledger.transferBatch([{ from: "alice", to: "bob", amountCents: 200 }]);
    ledger.schedulePayment(payment({ id: "from-source", amountCents: 100, dueAt: 5000 }));
    ledger.schedulePayment(
      payment({ id: "to-source", from: "bob", to: "alice", amountCents: 50, dueAt: 5000 }),
    );
    ledger.schedulePayment(
      payment({ id: "unrelated", from: "bob", to: "carol", amountCents: 25, dueAt: 5000 }),
    );

    clock.set(300);
    const result = ledger.mergeAccounts("alice", "bob");

    expect(result.source).toMatchObject({
      id: "alice",
      status: "merged",
      mergedInto: "bob",
      balanceCents: 0,
    });
    expect(result.target).toMatchObject({ id: "bob", status: "open", balanceCents: 1000 });

    expect(ledger.balanceAt("alice", 250)).toBe(800);
    expect(ledger.balanceAt("alice", 300)).toBe(0);
    expect(ledger.balanceAt("bob", 299)).toBe(200);
    expect(ledger.balanceAt("bob", 300)).toBe(1000);

    expect(ledger.getScheduledPayment("from-source")?.status).toBe("cancelled");
    expect(ledger.getScheduledPayment("to-source")?.status).toBe("cancelled");
    expect(ledger.getScheduledPayment("unrelated")?.status).toBe("pending");

    expect(codeOf(() => ledger.deposit("alice", 10))).toBe("ACCOUNT_MERGED");
    expect(
      codeOf(() => ledger.transferBatch([{ from: "alice", to: "carol", amountCents: 10 }])),
    ).toBe("ACCOUNT_MERGED");
    expect(codeOf(() => ledger.schedulePayment(payment({ dueAt: 9000 })))).toBe(
      "ACCOUNT_MERGED",
    );
  });

  it("rejects conflicting or repeated merges", () => {
    const { ledger } = setup();

    expect(codeOf(() => ledger.mergeAccounts("alice", "alice"))).toBe("CONFLICT");
    expect(codeOf(() => ledger.mergeAccounts("nobody", "alice"))).toBe("UNKNOWN_ACCOUNT");
    expect(codeOf(() => ledger.mergeAccounts("alice", "nobody"))).toBe("UNKNOWN_ACCOUNT");

    ledger.mergeAccounts("alice", "bob");
    expect(codeOf(() => ledger.mergeAccounts("alice", "bob"))).toBe("ACCOUNT_MERGED");
    expect(codeOf(() => ledger.mergeAccounts("carol", "alice"))).toBe("ACCOUNT_MERGED");
  });
});

describe("BankingLedger — concurrency", () => {
  it("never overdraws when batches race for the same account", async () => {
    const { ledger } = setup();

    const outcomes = await Promise.allSettled(
      Array.from({ length: 20 }, async () => {
        await Promise.resolve();
        return ledger.transferBatch([{ from: "alice", to: "bob", amountCents: 100 }]);
      }),
    );

    const fulfilled = outcomes.filter((outcome) => outcome.status === "fulfilled");
    const rejected = outcomes.filter((outcome) => outcome.status === "rejected");
    expect(fulfilled).toHaveLength(10);
    expect(rejected).toHaveLength(10);
    for (const outcome of rejected) {
      expect((outcome as PromiseRejectedResult).reason).toBeInstanceOf(LedgerError);
      expect((outcome as PromiseRejectedResult).reason.code).toBe("INSUFFICIENT_FUNDS");
    }

    expect(ledger.getAccount("alice").balanceCents).toBe(0);
    expect(ledger.getAccount("bob").balanceCents).toBe(1000);
    expect(ledger.getAccount("alice").balanceCents).toBeGreaterThanOrEqual(0);
  });
});

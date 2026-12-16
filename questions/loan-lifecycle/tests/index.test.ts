import { describe, expect, it } from "vitest";
import { LoanService } from "../src/index.js";

function make(): LoanService {
  let seq = 0;
  return new LoanService({ generateId: () => `loan-${++seq}` });
}

async function fundedLoan(service: LoanService, principal = 10_000): Promise<string> {
  const loan = service.createLoan("borrower-1", principal);
  await service.fundLoan(loan.id, principal);
  return loan.id;
}

describe("creation", () => {
  it("creates a pending loan with the full principal as balance", () => {
    const service = make();
    const loan = service.createLoan("borrower-1", 5000);
    expect(loan).toEqual({
      id: "loan-1",
      borrowerId: "borrower-1",
      principalCents: 5000,
      fundedCents: 0,
      balanceCents: 5000,
      status: "pending",
    });
  });

  it("validates borrower and principal", () => {
    const service = make();
    expect(() => service.createLoan("", 100)).toThrow(TypeError);
    expect(() => service.createLoan("b", 0)).toThrow(RangeError);
    expect(() => service.createLoan("b", -100)).toThrow(RangeError);
    expect(() => service.createLoan("b", 1.5)).toThrow(RangeError);
    expect(() => service.createLoan("b", Number.NaN)).toThrow(RangeError);
  });

  it("returns detached snapshots", async () => {
    const service = make();
    const id = await fundedLoan(service);
    const snap = service.getLoan(id);
    snap.balanceCents = 0;
    snap.status = "closed";
    expect(service.getLoan(id)).toMatchObject({ balanceCents: 10_000, status: "funded" });
  });

  it("throws for unknown loans", async () => {
    const service = make();
    expect(() => service.getLoan("nope")).toThrow(/not found/);
    await expect(service.fundLoan("nope", 100)).rejects.toThrow(/not found/);
    await expect(service.repay("nope", 100)).rejects.toThrow(/not found/);
  });
});

describe("funding", () => {
  it("supports partial funding and flips to funded at the principal", async () => {
    const service = make();
    const loan = service.createLoan("b", 1000);
    expect((await service.fundLoan(loan.id, 400)).status).toBe("pending");
    expect(service.getLoan(loan.id).fundedCents).toBe(400);
    const done = await service.fundLoan(loan.id, 600);
    expect(done).toMatchObject({ fundedCents: 1000, status: "funded" });
  });

  it("rejects funding beyond the principal and funding a funded loan", async () => {
    const service = make();
    const loan = service.createLoan("b", 1000);
    await expect(service.fundLoan(loan.id, 1001)).rejects.toThrow(RangeError);
    await service.fundLoan(loan.id, 1000);
    await expect(service.fundLoan(loan.id, 1)).rejects.toThrow(/fund/);
  });

  it("validates funding amounts", async () => {
    const service = make();
    const loan = service.createLoan("b", 1000);
    await expect(service.fundLoan(loan.id, 0)).rejects.toThrow(RangeError);
    await expect(service.fundLoan(loan.id, -50)).rejects.toThrow(RangeError);
  });

  it("never double-funds under concurrent calls", async () => {
    const service = make();
    const loan = service.createLoan("b", 1000);
    const results = await Promise.allSettled([
      service.fundLoan(loan.id, 1000),
      service.fundLoan(loan.id, 1000),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(service.getLoan(loan.id).fundedCents).toBe(1000);
  });
});

describe("repayment", () => {
  it("repays partially and closes at exactly zero", async () => {
    const service = make();
    const id = await fundedLoan(service, 1000);
    expect((await service.repay(id, 400)).balanceCents).toBe(600);
    expect(service.getLoan(id).status).toBe("funded");
    const closed = await service.repay(id, 600);
    expect(closed).toMatchObject({ balanceCents: 0, status: "closed" });
  });

  it("rejects overpayment instead of clamping to zero", async () => {
    const service = make();
    const id = await fundedLoan(service, 1000);
    await expect(service.repay(id, 1001)).rejects.toThrow(RangeError);
    expect(service.getLoan(id)).toMatchObject({ balanceCents: 1000, status: "funded" });
  });

  it("rejects repayment of pending and closed loans", async () => {
    const service = make();
    const pending = service.createLoan("b", 1000);
    await expect(service.repay(pending.id, 10)).rejects.toThrow(/repay/);

    const id = await fundedLoan(service, 500);
    await service.repay(id, 500);
    await expect(service.repay(id, 1)).rejects.toThrow(/repay/);
    await expect(service.fundLoan(id, 1)).rejects.toThrow(/fund/);
  });

  it("validates repayment amounts (negative repayments must not mint balance)", async () => {
    const service = make();
    const id = await fundedLoan(service, 1000);
    await expect(service.repay(id, -100)).rejects.toThrow(RangeError);
    await expect(service.repay(id, 0)).rejects.toThrow(RangeError);
    expect(service.getLoan(id).balanceCents).toBe(1000);
  });
});

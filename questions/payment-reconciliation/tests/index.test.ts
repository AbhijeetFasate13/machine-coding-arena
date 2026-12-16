import { describe, expect, it } from "vitest";
import { PaymentReconciliationService } from "../src/index.js";

const DAY = 24 * 60 * 60 * 1000;
const DUE = Date.UTC(2024, 0, 31);

function make(): PaymentReconciliationService {
  const service = new PaymentReconciliationService();
  service.registerInvoice({ id: "inv-1", amountCents: 10_000, reference: "REF-1", dueAt: DUE });
  service.registerInvoice({ id: "inv-2", amountCents: 5_000, reference: "REF-2", dueAt: DUE });
  return service;
}

describe("matching tiers", () => {
  it("matches by invoiceId and supports partial then full payment", () => {
    const service = make();
    const part = service.ingestPayment({ id: "p1", invoiceId: "inv-1", amountCents: 4000, paidAt: DUE });
    expect(part).toEqual({ paymentId: "p1", invoiceId: "inv-1", tier: "invoice_id" });
    expect(service.getInvoice("inv-1")).toMatchObject({ status: "partial", paidCents: 4000, remainingCents: 6000 });

    service.ingestPayment({ id: "p2", invoiceId: "inv-1", amountCents: 6000, paidAt: DUE });
    expect(service.getInvoice("inv-1")).toMatchObject({ status: "paid", remainingCents: 0 });
  });

  it("falls back to reference matching", () => {
    const service = make();
    const result = service.ingestPayment({ id: "p1", reference: "REF-2", amountCents: 5000, paidAt: DUE });
    expect(result).toMatchObject({ invoiceId: "inv-2", tier: "reference" });
  });

  it("falls back to exact-amount window matching only when unique", () => {
    const service = make();
    const result = service.ingestPayment({ id: "p1", amountCents: 5000, paidAt: DUE + DAY });
    expect(result).toMatchObject({ invoiceId: "inv-2", tier: "amount_window" });

    const ambiguous = new PaymentReconciliationService();
    ambiguous.registerInvoice({ id: "a", amountCents: 1000, dueAt: DUE });
    ambiguous.registerInvoice({ id: "b", amountCents: 1000, dueAt: DUE });
    const result2 = ambiguous.ingestPayment({ id: "p1", amountCents: 1000, paidAt: DUE });
    expect(result2.invoiceId).toBeNull();
  });

  it("amount-window requires the exact remaining amount and a 30-day window", () => {
    const service = make();
    // 4000 does not equal any remaining balance.
    expect(service.ingestPayment({ id: "p1", amountCents: 4000, paidAt: DUE }).invoiceId).toBeNull();
    // 5000 matches inv-2 amount but is 31 days late.
    expect(service.ingestPayment({ id: "p2", amountCents: 5000, paidAt: DUE + 31 * DAY }).invoiceId).toBeNull();
    // Exactly 30 days is inside the window.
    expect(service.ingestPayment({ id: "p3", amountCents: 5000, paidAt: DUE + 30 * DAY }).tier).toBe("amount_window");
  });

  it("does not match an invoiceId payment that exceeds the remaining balance", () => {
    const service = make();
    const result = service.ingestPayment({ id: "p1", invoiceId: "inv-2", amountCents: 6000, paidAt: DUE });
    expect(result.invoiceId).toBeNull();
    expect(service.getInvoice("inv-2")).toMatchObject({ status: "open", paidCents: 0 });
    expect(service.listUnmatched().map((p) => p.id)).toEqual(["p1"]);
  });
});

describe("idempotency and batches", () => {
  it("replays a retried payment without double-applying", () => {
    const service = make();
    const first = service.ingestPayment({ id: "p1", invoiceId: "inv-1", amountCents: 10_000, paidAt: DUE });
    const retry = service.ingestPayment({ id: "p1", invoiceId: "inv-1", amountCents: 10_000, paidAt: DUE });
    expect(retry).toEqual(first);
    expect(service.getInvoice("inv-1")!.paidCents).toBe(10_000);
  });

  it("reconcileBatch is atomic when any payment is invalid", () => {
    const service = make();
    expect(() =>
      service.reconcileBatch([
        { id: "p1", invoiceId: "inv-1", amountCents: 10_000, paidAt: DUE },
        { id: "p2", invoiceId: "inv-2", amountCents: -5, paidAt: DUE },
      ]),
    ).toThrow(RangeError);
    expect(service.getInvoice("inv-1")).toMatchObject({ status: "open", paidCents: 0 });
    expect(service.listUnmatched()).toEqual([]);
  });

  it("reconcileBatch applies a valid batch in order", () => {
    const service = make();
    const results = service.reconcileBatch([
      { id: "p1", invoiceId: "inv-1", amountCents: 4000, paidAt: DUE },
      { id: "p2", invoiceId: "inv-1", amountCents: 6000, paidAt: DUE },
    ]);
    expect(results.map((r) => r.invoiceId)).toEqual(["inv-1", "inv-1"]);
    expect(service.getInvoice("inv-1")!.status).toBe("paid");
  });
});

describe("validation", () => {
  it("rejects duplicate invoices and bad amounts", () => {
    const service = make();
    expect(() => service.registerInvoice({ id: "inv-1", amountCents: 1, dueAt: DUE })).toThrow(RangeError);
    expect(() => service.registerInvoice({ id: "x", amountCents: 0, dueAt: DUE })).toThrow(RangeError);
    expect(() => service.registerInvoice({ id: "", amountCents: 1, dueAt: DUE })).toThrow(TypeError);
    expect(() => service.ingestPayment({ id: "p", amountCents: 1.5, paidAt: DUE })).toThrow(RangeError);
    expect(() => service.ingestPayment({ id: "", amountCents: 100, paidAt: DUE })).toThrow(TypeError);
    expect(service.getInvoice("missing")).toBeUndefined();
  });

  it("returns detached invoice views", () => {
    const service = make();
    const view = service.getInvoice("inv-1")!;
    view.invoice.amountCents = 1;
    expect(service.getInvoice("inv-1")!.invoice.amountCents).toBe(10_000);
  });
});

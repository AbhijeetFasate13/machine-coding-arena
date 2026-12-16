# Payment Reconciliation

**Medium · 60 minutes · Build · Idempotency, Transactions, Concurrency, Matching, Finance**

Invoices arrive from billing; payments arrive from the bank, often without a
clean invoice link. Reconciliation matches them in tiers, must be safe to
retry, and must never apply half a batch.

## What you are building

Implement `PaymentReconciliationService` in `src/index.ts`.

## Public API

```ts
export interface Invoice { id: string; amountCents: number; reference?: string; dueAt: number }
export interface Payment {
  id: string;
  invoiceId?: string;
  reference?: string;
  amountCents: number;
  paidAt: number;
}
export type MatchTier = "invoice_id" | "reference" | "amount_window";
export interface MatchResult { paymentId: string; invoiceId: string | null; tier: MatchTier | null }
export interface InvoiceView {
  invoice: Invoice;
  status: "open" | "partial" | "paid";
  paidCents: number;
  remainingCents: number;
}
export class PaymentReconciliationService {
  registerInvoice(invoice: Invoice): void;
  ingestPayment(payment: Payment): MatchResult;
  reconcileBatch(payments: Payment[]): MatchResult[];
  getInvoice(id: string): InvoiceView | undefined;
  listUnmatched(): Payment[];
}
```

## Requirements

- Validation: ids non-empty strings (`TypeError`); amounts positive safe
  integers (`RangeError`); timestamps finite numbers. Duplicate invoice ids
  throw `RangeError`.
- Matching, in order (a tier applies only if the payment does not exceed the
  invoice's remaining balance):
  1. `invoice_id`: `payment.invoiceId` names an existing invoice.
  2. `reference`: `payment.reference` equals an invoice's `reference`.
  3. `amount_window`: `amountCents` exactly equals an invoice's remaining
     balance **and** `|paidAt - dueAt| <= 30 days`, and exactly one invoice
     qualifies (ambiguous → unmatched).
- Unmatched payments are stored and returned by `listUnmatched()` sorted by
  payment id; their result is `{ invoiceId: null, tier: null }`.
- **Idempotency:** ingesting a payment id that was already ingested returns
  the original `MatchResult` and applies nothing again.
- **Atomic batches:** `reconcileBatch` validates every payment before applying
  any; an invalid payment throws and leaves state untouched.
- `getInvoice` returns a detached view with derived status
  (`open`/`partial`/`paid`) or `undefined` for unknown ids.

## Examples

```ts
const service = new PaymentReconciliationService();
service.registerInvoice({ id: "inv-1", amountCents: 10_000, reference: "REF-1", dueAt: 1000 });
service.ingestPayment({ id: "p1", reference: "REF-1", amountCents: 10_000, paidAt: 2000 });
// { paymentId: "p1", invoiceId: "inv-1", tier: "reference" }
```

## Constraints

- Pure in-memory; integer cents; no dependencies.

## Running the tests

```bash
mc test payment-reconciliation
```

Reference solution: `mc test payment-reconciliation --solution`.

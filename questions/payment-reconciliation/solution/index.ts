export interface Invoice {
  id: string;
  amountCents: number;
  reference?: string;
  dueAt: number;
}

export interface Payment {
  id: string;
  invoiceId?: string;
  reference?: string;
  amountCents: number;
  paidAt: number;
}

export type MatchTier = "invoice_id" | "reference" | "amount_window";

export interface MatchResult {
  paymentId: string;
  invoiceId: string | null;
  tier: MatchTier | null;
}

export type InvoiceStatus = "open" | "partial" | "paid";

export interface InvoiceView {
  invoice: Invoice;
  status: InvoiceStatus;
  paidCents: number;
  remainingCents: number;
}

const WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

function assertId(value: unknown, name: string): asserts value is string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(`${name} must be a non-empty string`);
  }
}

function assertCents(value: unknown, name: string): asserts value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive safe integer`);
  }
}

function assertTime(value: unknown, name: string): asserts value is number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
}

interface InvoiceState {
  invoice: Invoice;
  paidCents: number;
}

export class PaymentReconciliationService {
  private readonly invoices = new Map<string, InvoiceState>();
  private readonly payments = new Map<string, Payment>();
  private readonly results = new Map<string, MatchResult>();

  registerInvoice(invoice: Invoice): void {
    if (!invoice || typeof invoice !== "object") throw new TypeError("invoice must be an object");
    assertId(invoice.id, "id");
    assertCents(invoice.amountCents, "amountCents");
    assertTime(invoice.dueAt, "dueAt");
    if (invoice.reference !== undefined && typeof invoice.reference !== "string") {
      throw new TypeError("reference must be a string");
    }
    if (this.invoices.has(invoice.id)) {
      throw new RangeError(`duplicate invoice id: ${invoice.id}`);
    }
    this.invoices.set(invoice.id, { invoice: { ...invoice }, paidCents: 0 });
  }

  ingestPayment(payment: Payment): MatchResult {
    this.validatePayment(payment);
    const existing = this.results.get(payment.id);
    if (existing) return { ...existing };
    return { ...this.apply(payment) };
  }

  reconcileBatch(payments: Payment[]): MatchResult[] {
    if (!Array.isArray(payments)) throw new TypeError("payments must be an array");
    // Validate everything first so a bad batch applies nothing.
    for (const payment of payments) this.validatePayment(payment);
    const seen = new Set<string>();
    for (const payment of payments) {
      if (seen.has(payment.id)) {
        const prior = this.results.get(payment.id)?.invoiceId;
        void prior;
        // Duplicate within the batch: the second occurrence will replay the
        // first result during application; identical handling is fine.
      }
      seen.add(payment.id);
    }
    return payments.map((payment) => {
      const existing = this.results.get(payment.id);
      if (existing) return { ...existing };
      return { ...this.apply(payment) };
    });
  }

  getInvoice(id: string): InvoiceView | undefined {
    const state = this.invoices.get(id);
    if (!state) return undefined;
    const remainingCents = state.invoice.amountCents - state.paidCents;
    const status: InvoiceStatus =
      remainingCents === 0 ? "paid" : state.paidCents > 0 ? "partial" : "open";
    return {
      invoice: { ...state.invoice },
      status,
      paidCents: state.paidCents,
      remainingCents,
    };
  }

  listUnmatched(): Payment[] {
    const unmatched: Payment[] = [];
    for (const [id, payment] of this.payments) {
      if (this.results.get(id)?.invoiceId === null) unmatched.push({ ...payment });
    }
    unmatched.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return unmatched;
  }

  private validatePayment(payment: Payment): void {
    if (!payment || typeof payment !== "object") throw new TypeError("payment must be an object");
    assertId(payment.id, "id");
    assertCents(payment.amountCents, "amountCents");
    assertTime(payment.paidAt, "paidAt");
    if (payment.invoiceId !== undefined && typeof payment.invoiceId !== "string") {
      throw new TypeError("invoiceId must be a string");
    }
    if (payment.reference !== undefined && typeof payment.reference !== "string") {
      throw new TypeError("reference must be a string");
    }
  }

  private apply(payment: Payment): MatchResult {
    let invoiceId: string | null = null;
    let tier: MatchTier | null = null;

    if (payment.invoiceId !== undefined) {
      const state = this.invoices.get(payment.invoiceId);
      if (state && payment.amountCents <= state.invoice.amountCents - state.paidCents) {
        invoiceId = state.invoice.id;
        tier = "invoice_id";
      }
    }

    if (invoiceId === null && payment.reference !== undefined) {
      for (const state of this.invoices.values()) {
        if (
          state.invoice.reference === payment.reference &&
          payment.amountCents <= state.invoice.amountCents - state.paidCents
        ) {
          invoiceId = state.invoice.id;
          tier = "reference";
          break;
        }
      }
    }

    if (invoiceId === null) {
      const candidates = [...this.invoices.values()].filter(
        (state) =>
          state.invoice.amountCents - state.paidCents === payment.amountCents &&
          Math.abs(payment.paidAt - state.invoice.dueAt) <= WINDOW_MS,
      );
      if (candidates.length === 1) {
        invoiceId = candidates[0]!.invoice.id;
        tier = "amount_window";
      }
    }

    if (invoiceId !== null) {
      this.invoices.get(invoiceId)!.paidCents += payment.amountCents;
    }
    this.payments.set(payment.id, { ...payment });
    const result: MatchResult = { paymentId: payment.id, invoiceId, tier };
    this.results.set(payment.id, result);
    return result;
  }
}

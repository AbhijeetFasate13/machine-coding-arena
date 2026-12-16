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

export class PaymentReconciliationService {
  registerInvoice(_invoice: Invoice): void {
    throw new Error("Not implemented: registerInvoice");
  }

  ingestPayment(_payment: Payment): MatchResult {
    throw new Error("Not implemented: ingestPayment");
  }

  reconcileBatch(_payments: Payment[]): MatchResult[] {
    throw new Error("Not implemented: reconcileBatch");
  }

  getInvoice(_id: string): InvoiceView | undefined {
    throw new Error("Not implemented: getInvoice");
  }

  listUnmatched(): Payment[] {
    throw new Error("Not implemented: listUnmatched");
  }
}

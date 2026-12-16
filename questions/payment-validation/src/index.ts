export type PaymentField =
  | "cardNumber"
  | "expiry"
  | "cvv"
  | "amountCents"
  | "cardholderName";

export interface PaymentValues {
  cardNumber: string;
  expiry: string;
  cvv: string;
  /** Raw text entered for the amount, validated as integer cents. */
  amountCents: string;
  cardholderName: string;
}

export type PaymentErrorCode =
  | "required"
  | "invalid-card-number"
  | "invalid-expiry"
  | "expired-card"
  | "invalid-cvv"
  | "invalid-amount";

export type PaymentErrors = Partial<Record<PaymentField, PaymentErrorCode>>;

export interface PaymentFormOptions {
  /** Injected millisecond clock. Defaults to Date.now. */
  now?: () => number;
}

export class PaymentForm {
  private readonly now: () => number;

  constructor(options: PaymentFormOptions = {}) {
    this.now = options.now ?? (() => Date.now());
  }

  setField(_field: PaymentField, _value: string): void {
    throw new Error("Not implemented: PaymentForm.setField");
  }

  touch(_field: PaymentField): void {
    throw new Error("Not implemented: PaymentForm.touch");
  }

  validate(): boolean {
    throw new Error("Not implemented: PaymentForm.validate");
  }

  getErrors(): PaymentErrors {
    throw new Error("Not implemented: PaymentForm.getErrors");
  }

  getVisibleErrors(): PaymentErrors {
    throw new Error("Not implemented: PaymentForm.getVisibleErrors");
  }

  getValues(): PaymentValues {
    throw new Error("Not implemented: PaymentForm.getValues");
  }

  canSubmit(): boolean {
    throw new Error("Not implemented: PaymentForm.canSubmit");
  }

  reset(): void {
    throw new Error("Not implemented: PaymentForm.reset");
  }
}

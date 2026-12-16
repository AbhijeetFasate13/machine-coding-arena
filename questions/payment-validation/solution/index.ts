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

const FIELDS: readonly PaymentField[] = [
  "cardNumber",
  "expiry",
  "cvv",
  "amountCents",
  "cardholderName",
];

function emptyValues(): PaymentValues {
  return {
    cardNumber: "",
    expiry: "",
    cvv: "",
    amountCents: "",
    cardholderName: "",
  };
}

function assertField(value: unknown): asserts value is PaymentField {
  if (!FIELDS.includes(value as PaymentField)) {
    throw new TypeError(`unknown payment field: ${String(value)}`);
  }
}

function isEmpty(value: string): boolean {
  return value.trim().length === 0;
}

function passesLuhn(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    let digit = digits.charCodeAt(index) - 48;
    if (double) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    double = !double;
  }
  return sum % 10 === 0;
}

function validateCardNumber(value: string): PaymentErrorCode | undefined {
  const digits = value.replace(/[ -]/g, "");
  if (!/^\d{12,19}$/.test(digits) || !passesLuhn(digits)) {
    return "invalid-card-number";
  }
  return undefined;
}

function validateExpiry(
  value: string,
  now: number,
): PaymentErrorCode | undefined {
  const match = /^(\d{2})\/(\d{2})$/.exec(value);
  if (!match) return "invalid-expiry";

  const month = Number(match[1]);
  const year = 2000 + Number(match[2]);
  if (month < 1 || month > 12) return "invalid-expiry";

  const current = new Date(now);
  const currentYear = current.getUTCFullYear();
  const currentMonth = current.getUTCMonth() + 1;
  if (year < currentYear || (year === currentYear && month < currentMonth)) {
    return "expired-card";
  }
  return undefined;
}

function validateAmount(value: string): PaymentErrorCode | undefined {
  if (!/^[1-9]\d*$/.test(value)) return "invalid-amount";
  if (!Number.isSafeInteger(Number(value))) return "invalid-amount";
  return undefined;
}

function validateField(
  field: PaymentField,
  value: string,
  now: number,
): PaymentErrorCode | undefined {
  if (isEmpty(value)) return "required";

  switch (field) {
    case "cardNumber":
      return validateCardNumber(value);
    case "expiry":
      return validateExpiry(value, now);
    case "cvv":
      return /^\d{3,4}$/.test(value) ? undefined : "invalid-cvv";
    case "amountCents":
      return validateAmount(value);
    case "cardholderName":
      return undefined;
  }
}

export class PaymentForm {
  private readonly now: () => number;
  private values: PaymentValues = emptyValues();
  private readonly touched = new Set<PaymentField>();

  constructor(options: PaymentFormOptions = {}) {
    if (options.now !== undefined && typeof options.now !== "function") {
      throw new TypeError("options.now must be a function");
    }
    this.now = options.now ?? (() => Date.now());
  }

  setField(field: PaymentField, value: string): void {
    assertField(field);
    if (typeof value !== "string") {
      throw new TypeError("field value must be a string");
    }
    this.values = { ...this.values, [field]: value };
  }

  touch(field: PaymentField): void {
    assertField(field);
    this.touched.add(field);
  }

  validate(): boolean {
    for (const field of FIELDS) {
      this.touched.add(field);
    }
    return Object.keys(this.computeErrors()).length === 0;
  }

  getErrors(): PaymentErrors {
    return this.computeErrors();
  }

  getVisibleErrors(): PaymentErrors {
    const errors = this.computeErrors();
    const visible: PaymentErrors = {};
    for (const field of FIELDS) {
      const code = errors[field];
      if (code !== undefined && this.touched.has(field)) {
        visible[field] = code;
      }
    }
    return visible;
  }

  getValues(): PaymentValues {
    return { ...this.values };
  }

  canSubmit(): boolean {
    return Object.keys(this.computeErrors()).length === 0;
  }

  reset(): void {
    this.values = emptyValues();
    this.touched.clear();
  }

  private computeErrors(): PaymentErrors {
    const now = this.now();
    const errors: PaymentErrors = {};
    for (const field of FIELDS) {
      const code = validateField(field, this.values[field], now);
      if (code !== undefined) {
        errors[field] = code;
      }
    }
    return errors;
  }
}

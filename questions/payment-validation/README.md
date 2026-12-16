# Payment Validation

**Medium · 60 minutes · Build · Input Validation, State Management, Boundary Conditions, Forms**

A checkout form can only be as trustworthy as its validation. Card numbers must pass
the Luhn checksum, an expiry is valid through the final day of its month, and the
submit button must stay disabled until every field is valid. Showing an error before
the shopper has touched a field feels punitive, so the form needs to distinguish
between errors that exist and errors that are visible.

## What you are building

Implement a framework-agnostic `PaymentForm` state model in `src/index.ts`. It stores
raw string inputs, tracks which fields the shopper has touched, validates every field
against a strict rule set, and exposes both the full error map and the touched-only
error map. There is no UI and no DOM access.

The current time is injected so expiry checks are deterministic. Calendar
comparisons use UTC; the day of the month never matters, because an expiry is valid
through the last day of its month.

## Public API

```ts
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
  constructor(options?: PaymentFormOptions);
  setField(field: PaymentField, value: string): void;
  touch(field: PaymentField): void;
  validate(): boolean;
  getErrors(): PaymentErrors;
  getVisibleErrors(): PaymentErrors;
  getValues(): PaymentValues;
  canSubmit(): boolean;
  reset(): void;
}
```

Every field starts as an empty string and no field starts touched. `options.now` must
be a function when provided.

## Requirements

### Field state

- `setField` replaces one value. It does not mark the field touched, and it does not
  clear the touched flag once set. Values are stored exactly as provided.
- `touch` marks a field touched. Touching the same field twice is a no-op.
- An unknown field name passed to `setField` or `touch` throws `TypeError`. A
  non-string value passed to `setField` throws `TypeError`.
- `getValues` returns a detached object containing all five raw values. Mutating it
  must not affect the form.
- `reset` restores every value to `""` and clears all touched flags.

### Error visibility

- `getErrors` returns an object containing an entry for every currently invalid
  field, whether or not it has been touched.
- `getVisibleErrors` returns only the errors whose fields have been touched.
- `validate` marks **all** fields touched, then returns `true` when the form has no
  errors. Calling it on an invalid form therefore makes every error visible.
- `canSubmit` returns `true` exactly when the form has no errors. It does **not**
  change touched state.
- Returning error objects must be detached copies; callers cannot mutate form state
  through them.

### Validation rules

A value that is empty or contains only whitespace reports `"required"` for every
field. Otherwise the field-specific rules apply in the order listed.

- **cardNumber**: remove all ASCII spaces and hyphens. The remainder must be 12–19
  digits and pass the Luhn checksum; otherwise report `"invalid-card-number"`.
- **expiry**: must match exactly `MM/YY`, where `MM` is `01`–`12` and `YY` is two
  digits interpreted as the year `2000 + YY`. Malformed input reports
  `"invalid-expiry"`.
  - An expiry is valid through the end of its month in UTC. Compare the expiry month
    with the UTC year and month of `now()`.
  - An expiry month earlier than the current month reports `"expired-card"`.
  - The current month and any future month are valid, regardless of the day.
- **cvv**: exactly 3 or 4 ASCII digits; otherwise report `"invalid-cvv"`.
- **amountCents**: must contain only ASCII digits, represent a positive safe integer,
  and have no leading zero (the single character `"0"` is invalid). Otherwise report
  `"invalid-amount"`. Values are not trimmed before this check.
- **cardholderName**: valid when the trimmed value is non-empty. Whitespace-only
  input reports `"required"`; there are no other name rules.

A field stops being in error as soon as `setField` gives it a valid value; touched
state is unaffected.

## Examples

```ts
const form = new PaymentForm({ now: () => Date.UTC(2026, 11, 15) });
form.setField("cardNumber", "4242 4242 4242 4242");
form.setField("expiry", "12/26");
form.setField("cvv", "123");
form.setField("amountCents", "1999");
form.setField("cardholderName", "Ada Lovelace");

form.canSubmit(); // true
form.getVisibleErrors(); // {} — nothing has been touched

form.setField("cvv", "12");
form.getVisibleErrors(); // {} — still untouched
form.getErrors(); // { cvv: "invalid-cvv" }
form.touch("cvv");
form.getVisibleErrors(); // { cvv: "invalid-cvv" }
form.validate(); // false; now every field is touched
```

```ts
form.setField("expiry", "11/26"); // clock month is 12/26
form.getErrors(); // { expiry: "expired-card" }
form.setField("expiry", "12/26"); // valid through 31 December 2026
form.getErrors(); // {}
```

## Constraints

- Pure TypeScript state. No React, no DOM, no network, no filesystem.
- No new dependencies.
- Do not use the system clock directly; every expiry decision must go through the
  injected `now`.
- Keep the public API exactly as specified; the tests import it directly.

## Running the tests

```bash
mc test payment-validation
```

Reference solution: `mc test payment-validation --solution`.

# Loan Lifecycle & Balance Management

**Medium · 60 minutes · Debug · AI Coding, Debugging, Concurrency, Transactions**

A lending service tracks loans from creation through funding to repayment.
Production incidents show balances going negative, loans being funded twice,
and repayments accepted before any funding happened.

## What you are building

Repair `LoanService` in `src/index.ts`.

### Symptoms

- `repay` on a pending or closed loan succeeds; overpaying silently clamps
  the balance to zero instead of failing.
- Two concurrent `fundLoan` calls for the full principal both succeed,
  leaving `fundedCents` at twice the principal.
- Negative/zero amounts and principals are accepted (a negative repayment
  *increases* the balance).

## Public API

```ts
export type LoanStatus = "pending" | "funded" | "closed";
export interface Loan {
  id: string;
  borrowerId: string;
  principalCents: number;
  fundedCents: number;
  balanceCents: number;
  status: LoanStatus;
}
export class LoanService {
  constructor(options?: { generateId?: () => string });
  createLoan(borrowerId: string, principalCents: number): Loan;
  fundLoan(loanId: string, amountCents: number): Promise<Loan>;
  repay(loanId: string, amountCents: number): Promise<Loan>;
  getLoan(loanId: string): Loan;
}
```

## Requirements

- `createLoan`: non-empty `borrowerId` (`TypeError`), positive safe-integer
  `principalCents` (`RangeError`). New loans are `pending` with
  `fundedCents: 0` and `balanceCents === principalCents`.
- `fundLoan`: pending loans only (else `Error` mentioning `fund`); amount is a
  positive safe integer (`RangeError`) and `fundedCents + amount` must not
  exceed the principal (`RangeError`). Partial funding keeps `pending`;
  reaching the principal flips to `funded`.
- `repay`: funded loans only (else `Error` mentioning `repay`); amount is a
  positive safe integer and must not exceed `balanceCents` (`RangeError` —
  overpayment is rejected, never clamped). Balance reaching exactly 0 closes
  the loan.
- Unknown loan ids throw an `Error` containing `not found`.
- **Atomic transitions:** although `fundLoan`/`repay` are `async`, the
  check-and-mutate sequence must not `await` in between, so concurrent calls
  cannot both succeed against the same state.
- All returned loans are snapshots; mutating them does not affect the service.

## Examples

```ts
const service = new LoanService();
const loan = service.createLoan("borrower-1", 10_000);
await service.fundLoan(loan.id, 10_000); // funded
await service.repay(loan.id, 4_000); // balance 6000
await service.repay(loan.id, 6_000); // closed, balance 0
```

## Constraints

- Pure in-memory; integer cents; no dependencies.

## Running the tests

```bash
mc test loan-lifecycle
```

Reference solution: `mc test loan-lifecycle --solution`.

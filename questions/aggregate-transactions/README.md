# Aggregate Transactions

**Medium · 60 minutes · Build · Data Aggregation, Business Rules, Integer Arithmetic, Finance**

Card settlements arrive as individual transactions. Finance needs them rolled
up into per-merchant receivables, then split between contracts and the merchant
without a cent appearing or disappearing.

## What you are building

Implement two pure functions in `src/index.ts`: `aggregateTransactions` and
`splitReceivable`.

## Public API

```ts
export interface CardTransaction {
  id: string;
  merchantId: string;
  settlementDate: string; // YYYY-MM-DD
  amountCents: number;
}
export interface Receivable {
  merchantId: string;
  settlementDate: string;
  grossCents: number;
  transactionIds: string[];
}
export type SplitRule =
  | { contractId: string; kind: "fixed"; amountCents: number }
  | { contractId: string; kind: "percent"; percent: number };
export interface SplitResult {
  lines: Array<{ contractId: string; amountCents: number }>;
  merchantCents: number;
  totalCents: number;
}
export function aggregateTransactions(transactions: CardTransaction[]): Receivable[];
export function splitReceivable(amountCents: number, rules: SplitRule[]): SplitResult;
```

## Requirements

### aggregateTransactions

- Group by `(merchantId, settlementDate)`; `grossCents` is the integer sum.
- `transactionIds` sorted ascending; groups sorted by merchant, then date.
- Validate: non-empty `id`/`merchantId` (`TypeError`), `amountCents` a positive
  safe integer (`RangeError`), `settlementDate` a real `YYYY-MM-DD` calendar
  date. Duplicate transaction ids throw `RangeError`.
- A group gross overflowing `Number.MAX_SAFE_INTEGER` throws `RangeError`.
- Empty input returns `[]`. Inputs are not mutated.

### splitReceivable

- `amountCents` is a non-negative safe integer. Rules: unique non-empty
  `contractId`s; fixed amounts are non-negative safe integers; percents are
  integers 0–100.
- Percent lines allocate `floor(amountCents * percent / 100)`.
- Total percent must not exceed 100, and fixed + percent allocations must not
  exceed the amount — otherwise `RangeError` (nothing is partially applied;
  the function either returns a full split or throws).
- `merchantCents = amountCents - sum(lines)`; lines sorted by `contractId`.
  Lines + merchant always sum exactly to `totalCents`.

## Examples

```ts
aggregateTransactions([
  { id: "t1", merchantId: "m1", settlementDate: "2024-01-01", amountCents: 100 },
  { id: "t2", merchantId: "m1", settlementDate: "2024-01-01", amountCents: 250 },
]);
// [{ merchantId: "m1", settlementDate: "2024-01-01", grossCents: 350, transactionIds: ["t1", "t2"] }]

splitReceivable(10_000, [
  { contractId: "c1", kind: "fixed", amountCents: 1000 },
  { contractId: "c2", kind: "percent", percent: 25 },
]);
// lines: c1=1000, c2=2500; merchantCents: 6500
```

## Constraints

- Pure functions; integer cents only, never floats for money.
- No dependencies.

## Running the tests

```bash
mc test aggregate-transactions
```

Reference solution: `mc test aggregate-transactions --solution`.

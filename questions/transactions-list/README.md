# Transactions List

**Medium · 60 minutes · Build · State Management, Data Isolation, Data Transformation, View Models**

A banking dashboard shows a customer's recent card activity. The screen needs a
model that owns the transaction data, filters it by credit or debit, and reports
totals in exact cents. Refreshing the data must not reset the filter the shopper
selected, and every render reads through snapshots that cannot accidentally mutate
the source of truth.

## What you are building

Implement a `TransactionsListModel` in `src/index.ts`. It stores a validated copy of
the transactions, exposes a credit/debit filter, and derives the visible list and a
summary from the current data and filter. The model is framework-agnostic: no React,
no DOM, no subscription layer.

Transactions are ordered by `timestamp` ascending. When two transactions share a
timestamp, the lexicographically smaller `id` comes first. This ordering is
deterministic and does not depend on the input order or the machine locale.

## Public API

```ts
export type TransactionType = "credit" | "debit";
export type TransactionFilter = "all" | "credit" | "debit";

export interface Transaction {
  id: string;
  type: TransactionType;
  /** Positive amount in integer cents. */
  amountCents: number;
  /** Millisecond epoch timestamp. */
  timestamp: number;
  description: string;
}

export interface TransactionSummary {
  count: number;
  creditCents: number;
  debitCents: number;
  netCents: number;
}

export interface TransactionsSnapshot {
  filter: TransactionFilter;
  transactions: Transaction[];
  summary: TransactionSummary;
}

export class TransactionsListModel {
  constructor(transactions?: Transaction[]);
  replaceTransactions(transactions: Transaction[]): void;
  setFilter(filter: TransactionFilter): void;
  getFilter(): TransactionFilter;
  getVisibleTransactions(): Transaction[];
  getSummary(): TransactionSummary;
  getSnapshot(): TransactionsSnapshot;
}
```

The constructor accepts an optional initial list, behaves like a replace on a fresh
model, and starts with the filter `"all"`.

## Requirements

### Validation and replacement

- `replaceTransactions` validates the **entire** input before changing any state. If
  validation fails, the previous transactions and filter remain untouched.
- The argument must be an array; otherwise throw `TypeError`.
- Every entry must be a non-null object; otherwise throw `TypeError`.
- `id` must be a non-empty string and unique within the list. A malformed id throws
  `TypeError`; a duplicate id throws `RangeError`.
- `type` must be exactly `"credit"` or `"debit"`; otherwise throw `RangeError`.
- `amountCents` must be a positive safe integer; otherwise throw `RangeError`.
- `timestamp` must be a non-negative safe integer; otherwise throw `RangeError`.
- `description` must be a string (empty strings are allowed); otherwise throw
  `TypeError`.
- Replacement keeps the current filter.
- The model copies the entries it stores. Mutating the input array or its objects
  after the call must not affect the model, and the model must never mutate the
  input.

### Ordering and filtering

- The model always exposes transactions ordered by `timestamp` ascending, then by
  `id` ascending using plain string comparison (not locale-aware comparison).
- `setFilter` accepts only `"all"`, `"credit"`, or `"debit"`. A non-string throws
  `TypeError`; any other string throws `RangeError` and leaves the filter unchanged.
- `getFilter` returns the active filter.
- `getVisibleTransactions` returns a new array of detached transaction copies for
  the active filter. `"all"` returns every transaction; `"credit"` and `"debit"`
  return only matching types, still ordered as above.

### Summary and snapshots

- `getSummary` describes the **currently visible** transactions:
  - `count` is the number of visible transactions.
  - `creditCents` is the sum of visible credit amounts.
  - `debitCents` is the sum of visible debit amounts.
  - `netCents` is `creditCents - debitCents` and may be negative.
- All summary values are integers. With no visible transactions every summary field
  is `0`.
- `getSnapshot` returns `{ filter, transactions, summary }`, where `transactions`
  is the visible list and `summary` is its summary. All nested values are detached
  copies; mutating the snapshot must not affect the model.

## Examples

```ts
const model = new TransactionsListModel([
  { id: "b", type: "credit", amountCents: 5000, timestamp: 200, description: "Refund" },
  { id: "a", type: "debit", amountCents: 1200, timestamp: 200, description: "Coffee" },
  { id: "c", type: "credit", amountCents: 2500, timestamp: 100, description: "Sale" },
]);

model.getVisibleTransactions().map((tx) => tx.id);
// ["c", "a", "b"] — timestamp order, then id for the tie at 200

model.getSummary();
// { count: 3, creditCents: 7500, debitCents: 1200, netCents: 6300 }

model.setFilter("debit");
model.replaceTransactions(newTransactions); // filter stays "debit"
model.getFilter(); // "debit"
```

```ts
model.setFilter("debit");
model.getVisibleTransactions().length; // only debit rows
model.getSummary().netCents; // negative debit total
```

## Constraints

- Pure in-memory TypeScript. No React, no database, no network, no filesystem.
- No new dependencies.
- Amounts are integer cents; never use floating-point currency arithmetic.
- Keep the public API exactly as specified; the tests import it directly.

## Running the tests

```bash
mc test transactions-list
```

Reference solution: `mc test transactions-list --solution`.

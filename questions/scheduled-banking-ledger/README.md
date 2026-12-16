# Scheduled Banking Ledger

**Medium · 60 minutes · Build · State Management, Transactions, Scheduling, Ranking, History**

A treasury team needs a small in-memory ledger for customer accounts. Money moves
through deposits, immediate transfer batches, and scheduled payments that are
processed later. Auditors must be able to ask what an account balance was at any
past millisecond, and a back-office merge tool must fold one account into another
without losing history.

## What you are building

Implement `BankingLedger` in `src/index.ts`. The ledger keeps accounts, an
append-only list of signed entries, a balance per account, and scheduled payments.

- Every entry has a signed `amountCents`: credits are positive, debits are
  negative. A transfer appends a negative `transfer-out` entry to the source and
  a positive `transfer-in` entry to the target at the same timestamp.
- Balances are derived from entries. A historical balance is the sum of the
  entries for an account with `at <= timestamp`.
- Scheduled payments are due when `dueAt <= now`. Processing is idempotent: a
  paid payment is never charged twice, and an underfunded payment stays pending
  so a later deposit can fund it.
- A transfer batch is all-or-nothing: if any transfer would overdraw an account,
  nothing in the batch is applied.
- Merging accounts preserves the source's past balances, closes the source, and
  cancels pending payments that reference the source.

## Public API

```ts
export type AccountStatus = "open" | "merged";

export interface Account {
  id: string;
  owner: string;
  createdAt: number;
  status: AccountStatus;
  mergedInto: string | null;
  balanceCents: number;
}

export type EntryKind =
  | "deposit"
  | "transfer-in"
  | "transfer-out"
  | "merge-in"
  | "merge-out";

export interface LedgerEntry {
  id: string;
  accountId: string;
  kind: EntryKind;
  /** Signed amount in cents: credits are positive, debits are negative. */
  amountCents: number;
  at: number;
}

export interface TransferInput {
  from: string;
  to: string;
  amountCents: number;
}

export interface TransferReceipt {
  from: string;
  to: string;
  amountCents: number;
  at: number;
}

export interface SchedulePaymentInput {
  id: string;
  from: string;
  to: string;
  amountCents: number;
  dueAt: number;
}

export type PaymentStatus = "pending" | "paid" | "cancelled";

export interface ScheduledPayment {
  id: string;
  from: string;
  to: string;
  amountCents: number;
  dueAt: number;
  status: PaymentStatus;
  paidAt: number | null;
}

export type ProcessOutcome = "paid" | "insufficient-funds";

export interface ProcessResult {
  id: string;
  status: ProcessOutcome;
  amountCents: number;
}

export interface SpendingRank {
  accountId: string;
  totalCents: number;
  rank: number;
}

export interface MergeResult {
  source: Account;
  target: Account;
}

export type LedgerErrorCode =
  | "INVALID_INPUT"
  | "INVALID_AMOUNT"
  | "INVALID_TIME"
  | "UNKNOWN_ACCOUNT"
  | "ACCOUNT_MERGED"
  | "CONFLICT"
  | "INSUFFICIENT_FUNDS";

export class LedgerError extends Error {
  readonly code: LedgerErrorCode;
}

export interface BankingLedgerOptions {
  now?: () => number;
  nextId?: () => string;
}

export class BankingLedger {
  constructor(options?: BankingLedgerOptions);
  createAccount(owner: string, id?: string): Account;
  getAccount(accountId: string): Account;
  deposit(accountId: string, amountCents: number): LedgerEntry;
  schedulePayment(input: SchedulePaymentInput): ScheduledPayment;
  getScheduledPayment(id: string): ScheduledPayment | undefined;
  processDue(now?: number): ProcessResult[];
  transferBatch(transfers: TransferInput[]): TransferReceipt[];
  balanceAt(accountId: string, timestamp: number): number;
  spendingRanking(period: { from: number; to: number }): SpendingRank[];
  mergeAccounts(sourceId: string, targetId: string): MergeResult;
}
```

`options.now` defaults to `Date.now`; `options.nextId` defaults to a monotonic
counter. Every entry and every implicitly created account id comes from `nextId`.
Returned `Account`, `LedgerEntry`, and `ScheduledPayment` objects are copies: the
caller may mutate them without changing the ledger.

## Requirements

### Validation

- Throw `LedgerError` with the code shown. Amounts are integer cents:
  `amountCents` must be a positive safe integer (`INVALID_AMOUNT`). Timestamps
  must be safe integers (`INVALID_TIME`). Ids, owners, and account ids must be
  non-empty strings (`INVALID_INPUT`).
- `owner` is trimmed; an owner that is empty after trimming is invalid.
- Unknown accounts throw `UNKNOWN_ACCOUNT`. Closed accounts throw
  `ACCOUNT_MERGED` for any operation that would move money or add state.
- Duplicate account ids and reusing a payment id with a different payload throw
  `CONFLICT`.

### `createAccount(owner, id?)`

- `createdAt` is the current clock value. The account starts `open`, with
  `mergedInto: null` and `balanceCents: 0`.
- If `id` is omitted, `nextId()` supplies it.

### `deposit(accountId, amountCents)`

- Appends a `deposit` entry at the current clock value and returns it. Only open
  accounts accept deposits.

### `schedulePayment(input)`

- Both accounts must exist and be open; `from` and `to` must differ.
- The first call stores the payment as `pending` with `paidAt: null`.
- Repeating the same `id` with identical `from`, `to`, `amountCents`, and `dueAt`
  returns the stored payment unchanged, whatever its status. Repeating the id
  with any different field throws `CONFLICT`.

### `processDue(now = this.now())`

- Consider pending payments with `dueAt <= now`, ordered by `dueAt` ascending
  and then by `id` ascending (string comparison).
- If the source balance covers the amount, append a `transfer-out` and a
  `transfer-in` entry at `now`, mark the payment `paid` with `paidAt: now`, and
  record `{ status: "paid" }`.
- Otherwise leave it `pending` and record `{ status: "insufficient-funds" }`.
  A later `processDue` may pay it once the source has funds.
- Paid and cancelled payments are never processed again. Payments already paid
  are absent from the result, so a second call at the same time returns `[]`.
- The result array follows the processing order.

### `transferBatch(transfers)`

- Validate the entire array first: every entry needs two different existing open
  accounts and a positive integer amount. An empty array is valid and returns `[]`.
- Simulate the batch against working balances in array order. If any transfer
  would overdraw its source, throw `INSUFFICIENT_FUNDS` and apply nothing.
- On success append the entries for every transfer at the same clock value and
  return one receipt per input, in input order.

### `balanceAt(accountId, timestamp)`

- Sum the account's entries with `at <= timestamp`. The boundary is inclusive: an
  entry recorded at `t` is part of the balance at `t`. Before the first entry the
  balance is `0`.
- Works for merged accounts too; their history is immutable.

### `spendingRanking({ from, to })`

- Only `transfer-out` entries in the inclusive window `from <= at <= to` count.
  Deposits and merge entries are ignored.
- Group by account, sum the absolute outgoing cents, and drop accounts with a
  total of `0`.
- Sort by `totalCents` descending, then `accountId` ascending. Ranks are
  `1, 2, 3, ...` in that order with no gaps.
- Merged accounts keep their recorded spending. `from > to` throws `INVALID_TIME`.

### `mergeAccounts(sourceId, targetId)`

- Both accounts must exist, be open, and be different; otherwise
  `UNKNOWN_ACCOUNT`, `ACCOUNT_MERGED`, or `CONFLICT` respectively.
- At the current clock value, move the source balance to the target with a
  `merge-out` entry on the source and a `merge-in` entry on the target. A zero
  balance appends no entries.
- Mark the source `merged` with `mergedInto` set to the target. The source balance
  becomes `0` from the merge timestamp onward; `balanceAt` before the merge still
  returns the old balance.
- Cancel every pending payment whose `from` or `to` is the source.
- Return `{ source, target }` snapshots taken after the merge.

## Examples

```ts
let next = 0;
const ledger = new BankingLedger({ now: () => 0, nextId: () => `e${(next += 1)}` });
ledger.createAccount("Alice", "alice"); // balanceCents: 0
ledger.createAccount("Bob", "bob");

ledger.deposit("alice", 1000);
ledger.transferBatch([{ from: "alice", to: "bob", amountCents: 400 }]);
// alice 600, bob 400

ledger.schedulePayment({
  id: "rent",
  from: "alice",
  to: "bob",
  amountCents: 700,
  dueAt: 500,
});
ledger.processDue(499); // []
ledger.processDue(500); // [{ id: "rent", status: "insufficient-funds", ... }]
ledger.deposit("alice", 100);
ledger.processDue(600); // [{ id: "rent", status: "paid", ... }]
```

```ts
// Atomic batch: the second transfer overdraws alice, so neither is applied.
const ledger = new BankingLedger();
ledger.createAccount("Alice", "alice");
ledger.createAccount("Bob", "bob");
ledger.deposit("alice", 1000);

ledger.transferBatch([
  { from: "alice", to: "bob", amountCents: 100 },
  { from: "alice", to: "bob", amountCents: 999_999 },
]); // throws LedgerError with code INSUFFICIENT_FUNDS
// alice still has 1000 cents and bob still has 0
```

## Constraints

- Pure in-memory, synchronous, no database, no filesystem, no timers.
- No new dependencies.
- `check()`-style read-modify-write paths must be synchronous so racing calls
  cannot overdraw an account.
- Time and ids come only from the injected clock and generator.

## Running the tests

```bash
mc test scheduled-banking-ledger
```

Reference solution: `mc test scheduled-banking-ledger --solution`.

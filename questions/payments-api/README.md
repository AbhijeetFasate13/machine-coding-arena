# Payments API

**Medium · 60 minutes · Build · Database, REST API, Data Persistence, SQLite, Express**

A small account service records money in and out, computes balances, and must
survive restarts. Clients retry payment submissions, so writes need to be
idempotent; balances must never drift from the payment ledger.

## What you are building

Implement `createApp` in `src/index.ts` using `better-sqlite3`. The factory
returns an Express app (never calls `listen`); tests drive it with supertest.

## Public API

```ts
import type { Express } from "express";
export interface PaymentsApiOptions { dbPath?: string; now?: () => number }
export interface Account { id: string; ownerId: string; name: string; balanceCents: number }
export interface PaymentRecord {
  id: number;
  accountId: string;
  direction: "credit" | "debit";
  amountCents: number;
  balanceAfterCents: number;
  reference: string | null;
  createdAt: number;
}
export function createApp(options?: PaymentsApiOptions): Express;
```

## Requirements

- Schema creation is idempotent (`CREATE TABLE IF NOT EXISTS`); reopening the
  same file preserves accounts and payments. All SQL is parameterized.
- `POST /accounts` with `{ id, ownerId, name }` (all non-empty strings, no
  unknown fields) → `201 { account }` with `balanceCents: 0`. Duplicate id →
  `409 { error: "account_conflict" }`. Invalid bodies →
  `422 { error: "validation_error", details }`.
- `GET /accounts/:id` → `200 { account }`; `GET /accounts/:id/balance` →
  `200 { accountId, balanceCents }`; `GET /accounts/:id/payments` →
  `200 { payments }` in insertion order. Unknown accounts →
  `404 { error: "account_not_found" }`.
- `POST /accounts/:id/payments` with `{ amountCents, direction?, reference? }`:
  `amountCents` a positive safe integer; `direction` is `"credit"` (default)
  or `"debit"`. Unknown fields are rejected (422). A debit exceeding the
  balance → `422 { error: "insufficient_funds" }` and records nothing.
- Balance update and payment insert happen in one transaction;
  `balanceAfterCents` is the balance immediately after this payment. Money is
  integer cents.
- **Idempotency:** an `Idempotency-Key` header scopes to the account. Replaying
  the same key with the same body returns the original payment with `200` and
  applies nothing; the same key with a different body →
  `409 { error: "idempotency_conflict" }`.
- Malformed JSON → `400 { error: "invalid_json" }`; non-object bodies →
  `400 { error: "invalid_body" }`. Timestamps come from the injected `now`.

## Examples

```http
POST /accounts        {"id":"acct-1","ownerId":"o1","name":"Everyday"}
POST /accounts/acct-1/payments   {"amountCents":1000,"reference":"salary"}
GET  /accounts/acct-1/balance    -> {"accountId":"acct-1","balanceCents":1000}
```

## Constraints

- `express` + `better-sqlite3` only; no listening server in library code.
- Close nothing globally; a second `createApp` on the same file must see prior
  data.

## Running the tests

```bash
mc test payments-api
```

Reference solution: `mc test payments-api --solution`.

import express, { type Express, type NextFunction, type Request, type Response } from "express";
import Database from "better-sqlite3";

export interface PaymentsApiOptions {
  /** SQLite path. Defaults to ":memory:". */
  dbPath?: string;
  now?: () => number;
}

export interface Account {
  id: string;
  ownerId: string;
  name: string;
  balanceCents: number;
}

export interface PaymentRecord {
  id: number;
  accountId: string;
  direction: "credit" | "debit";
  amountCents: number;
  balanceAfterCents: number;
  reference: string | null;
  createdAt: number;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  balance_cents INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  direction TEXT NOT NULL CHECK (direction IN ('credit', 'debit')),
  amount_cents INTEGER NOT NULL,
  balance_after_cents INTEGER NOT NULL,
  reference TEXT,
  idempotency_key TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (account_id, idempotency_key)
);
`;

interface AccountRow { id: string; owner_id: string; name: string; balance_cents: number }
interface PaymentRow {
  id: number;
  account_id: string;
  direction: "credit" | "debit";
  amount_cents: number;
  balance_after_cents: number;
  reference: string | null;
  created_at: number;
}

function toAccount(row: AccountRow): Account {
  return { id: row.id, ownerId: row.owner_id, name: row.name, balanceCents: row.balance_cents };
}

function toPayment(row: PaymentRow): PaymentRecord {
  return {
    id: row.id,
    accountId: row.account_id,
    direction: row.direction,
    amountCents: row.amount_cents,
    balanceAfterCents: row.balance_after_cents,
    reference: row.reference,
    createdAt: row.created_at,
  };
}

export function createApp(options: PaymentsApiOptions = {}): Express {
  const db = new Database(options.dbPath ?? ":memory:");
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA);
  const now = options.now ?? (() => Date.now());

  const app = express();
  app.disable("x-powered-by");
  app.use(express.json());
  app.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (error instanceof SyntaxError) {
      res.status(400).json({ error: "invalid_json" });
      return;
    }
    next(error);
  });

  const getAccount = db.prepare("SELECT * FROM accounts WHERE id = ?");
  const insertAccount = db.prepare(
    "INSERT INTO accounts (id, owner_id, name, balance_cents) VALUES (?, ?, ?, 0)",
  );
  const insertPayment = db.prepare(
    `INSERT INTO payments (account_id, direction, amount_cents, balance_after_cents, reference, idempotency_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const paymentsByKey = db.prepare(
    "SELECT * FROM payments WHERE account_id = ? AND idempotency_key = ?",
  );
  const updateBalance = db.prepare("UPDATE accounts SET balance_cents = ? WHERE id = ?");
  const listPayments = db.prepare(
    "SELECT * FROM payments WHERE account_id = ? ORDER BY id ASC",
  );
  const getPaymentById = db.prepare("SELECT * FROM payments WHERE id = ?");

  function bodyObject(req: Request, res: Response): Record<string, unknown> | undefined {
    const body = req.body as unknown;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      res.status(400).json({ error: "invalid_body" });
      return undefined;
    }
    return body as Record<string, unknown>;
  }

  function validationError(res: Response, details: string[]): void {
    res.status(422).json({ error: "validation_error", details });
  }

  app.post("/accounts", (req, res) => {
    const body = bodyObject(req, res);
    if (!body) return;
    const details: string[] = [];
    for (const key of Object.keys(body)) {
      if (!["id", "ownerId", "name"].includes(key)) details.push(`unknown field: ${key}`);
    }
    if (typeof body.id !== "string" || body.id.trim().length === 0) details.push("id is required");
    if (typeof body.ownerId !== "string" || body.ownerId.trim().length === 0) details.push("ownerId is required");
    if (typeof body.name !== "string" || body.name.trim().length === 0) details.push("name is required");
    if (details.length > 0) return validationError(res, details);

    const existing = getAccount.get(body.id as string) as AccountRow | undefined;
    if (existing) {
      res.status(409).json({ error: "account_conflict" });
      return;
    }
    insertAccount.run(body.id, body.ownerId, body.name);
    res.status(201).json({
      account: { id: body.id, ownerId: body.ownerId, name: body.name, balanceCents: 0 },
    });
  });

  app.get("/accounts/:id", (req, res) => {
    const row = getAccount.get(req.params.id!) as AccountRow | undefined;
    if (!row) {
      res.status(404).json({ error: "account_not_found" });
      return;
    }
    res.json({ account: toAccount(row) });
  });

  app.get("/accounts/:id/balance", (req, res) => {
    const row = getAccount.get(req.params.id!) as AccountRow | undefined;
    if (!row) {
      res.status(404).json({ error: "account_not_found" });
      return;
    }
    res.json({ accountId: row.id, balanceCents: row.balance_cents });
  });

  app.post("/accounts/:id/payments", (req, res) => {
    const body = bodyObject(req, res);
    if (!body) return;
    const accountId = req.params.id!;
    const account = getAccount.get(accountId) as AccountRow | undefined;
    if (!account) {
      res.status(404).json({ error: "account_not_found" });
      return;
    }

    const details: string[] = [];
    for (const key of Object.keys(body)) {
      if (!["direction", "amountCents", "reference"].includes(key)) details.push(`unknown field: ${key}`);
    }
    const direction = body.direction === undefined ? "credit" : body.direction;
    if (direction !== "credit" && direction !== "debit") details.push('direction must be "credit" or "debit"');
    if (
      typeof body.amountCents !== "number" ||
      !Number.isSafeInteger(body.amountCents) ||
      body.amountCents <= 0
    ) {
      details.push("amountCents must be a positive safe integer");
    }
    if (body.reference !== undefined && typeof body.reference !== "string") {
      details.push("reference must be a string");
    }
    if (details.length > 0) return validationError(res, details);

    const amountCents = body.amountCents as number;
    const idempotencyKey = req.get("idempotency-key") ?? null;

    if (idempotencyKey !== null) {
      const prior = paymentsByKey.get(accountId, idempotencyKey) as PaymentRow | undefined;
      if (prior) {
        const sameBody =
          prior.direction === direction &&
          prior.amount_cents === amountCents &&
          (prior.reference ?? null) === (body.reference ?? null);
        if (!sameBody) {
          res.status(409).json({ error: "idempotency_conflict" });
          return;
        }
        res.status(200).json({ payment: toPayment(prior) });
        return;
      }
    }

    if (direction === "debit" && amountCents > account.balance_cents) {
      res.status(422).json({ error: "insufficient_funds" });
      return;
    }

    const createdAt = now();
    const balanceAfter =
      direction === "credit" ? account.balance_cents + amountCents : account.balance_cents - amountCents;

    const txn = db.transaction(() => {
      updateBalance.run(balanceAfter, accountId);
      const inserted = insertPayment.run(
        accountId,
        direction,
        amountCents,
        balanceAfter,
        (body.reference as string | undefined) ?? null,
        idempotencyKey,
        createdAt,
      );
      return getPaymentById.get(Number(inserted.lastInsertRowid));
    });
    const payment = txn() as PaymentRow;
    res.status(201).json({ payment: toPayment(payment) });
  });

  app.get("/accounts/:id/payments", (req, res) => {
    const account = getAccount.get(req.params.id!) as AccountRow | undefined;
    if (!account) {
      res.status(404).json({ error: "account_not_found" });
      return;
    }
    const rows = listPayments.all(req.params.id!) as PaymentRow[];
    res.json({ payments: rows.map(toPayment) });
  });

  app.use((_req, res) => {
    res.status(404).json({ error: "not_found" });
  });

  return app;
}

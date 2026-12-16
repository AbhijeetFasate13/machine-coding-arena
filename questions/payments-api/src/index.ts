import type { Express } from "express";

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

export function createApp(_options: PaymentsApiOptions = {}): Express {
  throw new Error("Not implemented: createApp");
}

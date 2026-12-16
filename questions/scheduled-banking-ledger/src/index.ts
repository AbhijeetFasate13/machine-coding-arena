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

  constructor(code: LedgerErrorCode, message: string) {
    super(message);
    this.name = "LedgerError";
    this.code = code;
  }
}

export interface BankingLedgerOptions {
  /** Injected millisecond clock. Defaults to Date.now. */
  now?: () => number;
  /** Injected id generator. Defaults to a monotonic counter. */
  nextId?: () => string;
}

export class BankingLedger {
  private readonly now: () => number;
  private readonly nextId: () => string;

  constructor(options: BankingLedgerOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.nextId = options.nextId ?? (() => "id");
  }

  createAccount(_owner: string, _id?: string): Account {
    throw new Error("Not implemented: BankingLedger.createAccount");
  }

  getAccount(_accountId: string): Account {
    throw new Error("Not implemented: BankingLedger.getAccount");
  }

  deposit(_accountId: string, _amountCents: number): LedgerEntry {
    throw new Error("Not implemented: BankingLedger.deposit");
  }

  schedulePayment(_input: SchedulePaymentInput): ScheduledPayment {
    throw new Error("Not implemented: BankingLedger.schedulePayment");
  }

  getScheduledPayment(_id: string): ScheduledPayment | undefined {
    throw new Error("Not implemented: BankingLedger.getScheduledPayment");
  }

  processDue(_now?: number): ProcessResult[] {
    throw new Error("Not implemented: BankingLedger.processDue");
  }

  transferBatch(_transfers: TransferInput[]): TransferReceipt[] {
    throw new Error("Not implemented: BankingLedger.transferBatch");
  }

  balanceAt(_accountId: string, _timestamp: number): number {
    throw new Error("Not implemented: BankingLedger.balanceAt");
  }

  spendingRanking(_period: { from: number; to: number }): SpendingRank[] {
    throw new Error("Not implemented: BankingLedger.spendingRanking");
  }

  mergeAccounts(_sourceId: string, _targetId: string): MergeResult {
    throw new Error("Not implemented: BankingLedger.mergeAccounts");
  }
}

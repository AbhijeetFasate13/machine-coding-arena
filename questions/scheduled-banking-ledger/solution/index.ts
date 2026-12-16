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

interface AccountRecord {
  id: string;
  owner: string;
  createdAt: number;
  status: AccountStatus;
  mergedInto: string | null;
}

function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function defaultIdGenerator(): () => string {
  let counter = 0;
  return () => `id-${(counter += 1)}`;
}

function assertNonEmptyString(value: unknown, label: string): asserts value is string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new LedgerError("INVALID_INPUT", `${label} must be a non-empty string`);
  }
}

function assertAmount(amountCents: unknown): asserts amountCents is number {
  if (
    typeof amountCents !== "number" ||
    !Number.isSafeInteger(amountCents) ||
    amountCents <= 0
  ) {
    throw new LedgerError("INVALID_AMOUNT", "amountCents must be a positive integer");
  }
}

function assertTimestamp(value: unknown, label: string): asserts value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new LedgerError("INVALID_TIME", `${label} must be an integer millisecond timestamp`);
  }
}

export class BankingLedger {
  private readonly now: () => number;
  private readonly nextId: () => string;
  private readonly accounts = new Map<string, AccountRecord>();
  private readonly payments = new Map<string, ScheduledPayment>();
  private readonly entries: LedgerEntry[] = [];
  private readonly balances = new Map<string, number>();

  constructor(options: BankingLedgerOptions = {}) {
    if (options.now !== undefined && typeof options.now !== "function") {
      throw new TypeError("options.now must be a function");
    }
    if (options.nextId !== undefined && typeof options.nextId !== "function") {
      throw new TypeError("options.nextId must be a function");
    }
    this.now = options.now ?? (() => Date.now());
    this.nextId = options.nextId ?? defaultIdGenerator();
  }

  createAccount(owner: string, id?: string): Account {
    assertNonEmptyString(owner, "owner");
    const accountId = id ?? this.nextId();
    assertNonEmptyString(accountId, "id");
    if (this.accounts.has(accountId)) {
      throw new LedgerError("CONFLICT", `account ${accountId} already exists`);
    }

    const record: AccountRecord = {
      id: accountId,
      owner: owner.trim(),
      createdAt: this.currentTime(),
      status: "open",
      mergedInto: null,
    };
    this.accounts.set(accountId, record);
    this.balances.set(accountId, 0);
    return this.snapshot(record);
  }

  getAccount(accountId: string): Account {
    return this.snapshot(this.requireAccount(accountId));
  }

  deposit(accountId: string, amountCents: number): LedgerEntry {
    this.requireOpenAccount(accountId);
    assertAmount(amountCents);
    const entry = this.appendEntry(accountId, "deposit", amountCents, this.currentTime());
    return { ...entry };
  }

  schedulePayment(input: SchedulePaymentInput): ScheduledPayment {
    if (!input || typeof input !== "object") {
      throw new LedgerError("INVALID_INPUT", "payment must be an object");
    }
    assertNonEmptyString(input.id, "id");
    assertNonEmptyString(input.from, "from");
    assertNonEmptyString(input.to, "to");
    assertAmount(input.amountCents);
    assertTimestamp(input.dueAt, "dueAt");
    if (input.from === input.to) {
      throw new LedgerError("INVALID_INPUT", "from and to must be different accounts");
    }

    const existing = this.payments.get(input.id);
    if (existing) {
      const same =
        existing.from === input.from &&
        existing.to === input.to &&
        existing.amountCents === input.amountCents &&
        existing.dueAt === input.dueAt;
      if (!same) {
        throw new LedgerError("CONFLICT", `payment ${input.id} already exists with a different payload`);
      }
      return { ...existing };
    }

    this.requireOpenAccount(input.from);
    this.requireOpenAccount(input.to);

    const payment: ScheduledPayment = {
      id: input.id,
      from: input.from,
      to: input.to,
      amountCents: input.amountCents,
      dueAt: input.dueAt,
      status: "pending",
      paidAt: null,
    };
    this.payments.set(payment.id, payment);
    return { ...payment };
  }

  getScheduledPayment(id: string): ScheduledPayment | undefined {
    const payment = this.payments.get(id);
    return payment ? { ...payment } : undefined;
  }

  processDue(now: number = this.now()): ProcessResult[] {
    assertTimestamp(now, "now");

    const due = [...this.payments.values()]
      .filter((payment) => payment.status === "pending" && payment.dueAt <= now)
      .sort((a, b) => a.dueAt - b.dueAt || compareStrings(a.id, b.id));

    const results: ProcessResult[] = [];
    for (const payment of due) {
      const source = this.accounts.get(payment.from);
      const target = this.accounts.get(payment.to);
      if (!source || !target || source.status !== "open" || target.status !== "open") {
        payment.status = "cancelled";
        continue;
      }

      const balance = this.balances.get(payment.from) ?? 0;
      if (balance < payment.amountCents) {
        results.push({
          id: payment.id,
          status: "insufficient-funds",
          amountCents: payment.amountCents,
        });
        continue;
      }

      this.appendTransfer(payment.from, payment.to, payment.amountCents, now);
      payment.status = "paid";
      payment.paidAt = now;
      results.push({
        id: payment.id,
        status: "paid",
        amountCents: payment.amountCents,
      });
    }
    return results;
  }

  transferBatch(transfers: TransferInput[]): TransferReceipt[] {
    if (!Array.isArray(transfers)) {
      throw new LedgerError("INVALID_INPUT", "transfers must be an array");
    }
    const at = this.currentTime();

    for (const transfer of transfers) {
      if (!transfer || typeof transfer !== "object") {
        throw new LedgerError("INVALID_INPUT", "each transfer must be an object");
      }
      assertNonEmptyString(transfer.from, "from");
      assertNonEmptyString(transfer.to, "to");
      if (transfer.from === transfer.to) {
        throw new LedgerError("INVALID_INPUT", "from and to must be different accounts");
      }
      assertAmount(transfer.amountCents);
      this.requireOpenAccount(transfer.from);
      this.requireOpenAccount(transfer.to);
    }

    // Simulate the whole batch before touching the ledger so a failure leaves
    // every balance and history untouched.
    const working = new Map<string, number>();
    const balanceOf = (accountId: string): number => {
      const pending = working.get(accountId);
      if (pending !== undefined) return pending;
      return this.balances.get(accountId) ?? 0;
    };

    for (const transfer of transfers) {
      const available = balanceOf(transfer.from);
      if (available < transfer.amountCents) {
        throw new LedgerError(
          "INSUFFICIENT_FUNDS",
          `account ${transfer.from} has ${available} cents but needs ${transfer.amountCents}`,
        );
      }
      working.set(transfer.from, available - transfer.amountCents);
      working.set(transfer.to, balanceOf(transfer.to) + transfer.amountCents);
    }

    return transfers.map((transfer) => {
      this.appendTransfer(transfer.from, transfer.to, transfer.amountCents, at);
      return {
        from: transfer.from,
        to: transfer.to,
        amountCents: transfer.amountCents,
        at,
      };
    });
  }

  balanceAt(accountId: string, timestamp: number): number {
    this.requireAccount(accountId);
    assertTimestamp(timestamp, "timestamp");
    let balance = 0;
    for (const entry of this.entries) {
      if (entry.accountId === accountId && entry.at <= timestamp) {
        balance += entry.amountCents;
      }
    }
    return balance;
  }

  spendingRanking(period: { from: number; to: number }): SpendingRank[] {
    if (!period || typeof period !== "object") {
      throw new LedgerError("INVALID_INPUT", "period must be an object");
    }
    assertTimestamp(period.from, "from");
    assertTimestamp(period.to, "to");
    if (period.from > period.to) {
      throw new LedgerError("INVALID_TIME", "period.from must not be after period.to");
    }

    const totals = new Map<string, number>();
    for (const entry of this.entries) {
      if (entry.kind !== "transfer-out") continue;
      if (entry.at < period.from || entry.at > period.to) continue;
      totals.set(entry.accountId, (totals.get(entry.accountId) ?? 0) - entry.amountCents);
    }

    return [...totals.entries()]
      .map(([accountId, totalCents]) => ({ accountId, totalCents }))
      .filter((row) => row.totalCents > 0)
      .sort((a, b) => b.totalCents - a.totalCents || compareStrings(a.accountId, b.accountId))
      .map((row, index) => ({ ...row, rank: index + 1 }));
  }

  mergeAccounts(sourceId: string, targetId: string): MergeResult {
    const source = this.requireAccount(sourceId);
    const target = this.requireAccount(targetId);
    if (sourceId === targetId) {
      throw new LedgerError("CONFLICT", "cannot merge an account into itself");
    }
    if (source.status !== "open" || target.status !== "open") {
      throw new LedgerError("ACCOUNT_MERGED", "both accounts must be open");
    }

    const at = this.currentTime();
    const amount = this.balances.get(sourceId) ?? 0;
    if (amount > 0) {
      this.appendEntry(sourceId, "merge-out", -amount, at);
      this.appendEntry(targetId, "merge-in", amount, at);
    }
    source.status = "merged";
    source.mergedInto = targetId;

    for (const payment of this.payments.values()) {
      if (payment.status !== "pending") continue;
      if (payment.from === sourceId || payment.to === sourceId) {
        payment.status = "cancelled";
      }
    }

    return { source: this.snapshot(source), target: this.snapshot(target) };
  }

  private currentTime(): number {
    const at = this.now();
    assertTimestamp(at, "now");
    return at;
  }

  private requireAccount(accountId: string): AccountRecord {
    assertNonEmptyString(accountId, "accountId");
    const account = this.accounts.get(accountId);
    if (!account) {
      throw new LedgerError("UNKNOWN_ACCOUNT", `account ${accountId} does not exist`);
    }
    return account;
  }

  private requireOpenAccount(accountId: string): AccountRecord {
    const account = this.requireAccount(accountId);
    if (account.status !== "open") {
      throw new LedgerError("ACCOUNT_MERGED", `account ${accountId} is merged`);
    }
    return account;
  }

  private snapshot(record: AccountRecord): Account {
    return {
      id: record.id,
      owner: record.owner,
      createdAt: record.createdAt,
      status: record.status,
      mergedInto: record.mergedInto,
      balanceCents: this.balances.get(record.id) ?? 0,
    };
  }

  private appendTransfer(from: string, to: string, amountCents: number, at: number): void {
    this.appendEntry(from, "transfer-out", -amountCents, at);
    this.appendEntry(to, "transfer-in", amountCents, at);
  }

  private appendEntry(
    accountId: string,
    kind: EntryKind,
    amountCents: number,
    at: number,
  ): LedgerEntry {
    const entry: LedgerEntry = {
      id: this.nextId(),
      accountId,
      kind,
      amountCents,
      at,
    };
    this.entries.push(entry);
    this.balances.set(accountId, (this.balances.get(accountId) ?? 0) + amountCents);
    return entry;
  }
}

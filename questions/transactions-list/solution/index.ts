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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertNonEmptyString(value: unknown, label: string): asserts value is string {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`${label} must be a non-empty string`);
  }
}

function assertPositiveSafeInteger(
  value: unknown,
  label: string,
): asserts value is number {
  if (!Number.isSafeInteger(value) || (value as number) <= 0) {
    throw new RangeError(`${label} must be a positive safe integer`);
  }
}

function assertNonNegativeSafeInteger(
  value: unknown,
  label: string,
): asserts value is number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new RangeError(`${label} must be a non-negative safe integer`);
  }
}

function assertFilter(value: unknown): asserts value is TransactionFilter {
  if (typeof value !== "string") {
    throw new TypeError("filter must be a string");
  }
  if (value !== "all" && value !== "credit" && value !== "debit") {
    throw new RangeError(`unknown filter: ${value}`);
  }
}

function compareTransactions(left: Transaction, right: Transaction): number {
  if (left.timestamp !== right.timestamp) {
    return left.timestamp - right.timestamp;
  }
  if (left.id < right.id) return -1;
  if (left.id > right.id) return 1;
  return 0;
}

function normaliseTransactions(input: unknown): Transaction[] {
  if (!Array.isArray(input)) {
    throw new TypeError("transactions must be an array");
  }

  const seen = new Set<string>();
  const transactions: Transaction[] = [];

  for (const raw of input as unknown[]) {
    if (!isRecord(raw)) {
      throw new TypeError("transactions entries must be objects");
    }

    assertNonEmptyString(raw.id, "id");
    assertPositiveSafeInteger(raw.amountCents, "amountCents");
    assertNonNegativeSafeInteger(raw.timestamp, "timestamp");
    if (raw.type !== "credit" && raw.type !== "debit") {
      throw new RangeError(`unknown transaction type: ${String(raw.type)}`);
    }
    if (typeof raw.description !== "string") {
      throw new TypeError("description must be a string");
    }
    if (seen.has(raw.id)) {
      throw new RangeError(`duplicate transaction id: ${raw.id}`);
    }

    seen.add(raw.id);
    transactions.push({
      id: raw.id,
      type: raw.type,
      amountCents: raw.amountCents,
      timestamp: raw.timestamp,
      description: raw.description,
    });
  }

  return transactions.sort(compareTransactions);
}

function summarize(transactions: Transaction[]): TransactionSummary {
  let count = 0;
  let creditCents = 0;
  let debitCents = 0;

  for (const transaction of transactions) {
    count += 1;
    if (transaction.type === "credit") {
      creditCents += transaction.amountCents;
    } else {
      debitCents += transaction.amountCents;
    }
  }

  return {
    count,
    creditCents,
    debitCents,
    netCents: creditCents - debitCents,
  };
}

export class TransactionsListModel {
  private transactions: Transaction[] = [];
  private filter: TransactionFilter = "all";

  constructor(transactions: Transaction[] = []) {
    this.replaceTransactions(transactions);
  }

  replaceTransactions(transactions: Transaction[]): void {
    this.transactions = normaliseTransactions(transactions);
  }

  setFilter(filter: TransactionFilter): void {
    assertFilter(filter);
    this.filter = filter;
  }

  getFilter(): TransactionFilter {
    return this.filter;
  }

  getVisibleTransactions(): Transaction[] {
    return this.transactions
      .filter((transaction) => this.isVisible(transaction))
      .map((transaction) => ({ ...transaction }));
  }

  getSummary(): TransactionSummary {
    return summarize(this.getVisibleTransactions());
  }

  getSnapshot(): TransactionsSnapshot {
    const transactions = this.getVisibleTransactions();
    return {
      filter: this.filter,
      transactions,
      summary: summarize(transactions),
    };
  }

  private isVisible(transaction: Transaction): boolean {
    return this.filter === "all" || transaction.type === this.filter;
  }
}

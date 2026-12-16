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
  private transactions: Transaction[];
  private filter: TransactionFilter = "all";

  constructor(transactions: Transaction[] = []) {
    this.transactions = transactions;
  }

  replaceTransactions(_transactions: Transaction[]): void {
    throw new Error("Not implemented: TransactionsListModel.replaceTransactions");
  }

  setFilter(_filter: TransactionFilter): void {
    throw new Error("Not implemented: TransactionsListModel.setFilter");
  }

  getFilter(): TransactionFilter {
    throw new Error("Not implemented: TransactionsListModel.getFilter");
  }

  getVisibleTransactions(): Transaction[] {
    throw new Error("Not implemented: TransactionsListModel.getVisibleTransactions");
  }

  getSummary(): TransactionSummary {
    throw new Error("Not implemented: TransactionsListModel.getSummary");
  }

  getSnapshot(): TransactionsSnapshot {
    throw new Error("Not implemented: TransactionsListModel.getSnapshot");
  }
}

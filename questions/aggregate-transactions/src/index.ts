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

export interface FixedSplitRule {
  contractId: string;
  kind: "fixed";
  amountCents: number;
}

export interface PercentSplitRule {
  contractId: string;
  kind: "percent";
  percent: number;
}

export type SplitRule = FixedSplitRule | PercentSplitRule;

export interface SplitLine {
  contractId: string;
  amountCents: number;
}

export interface SplitResult {
  lines: SplitLine[];
  merchantCents: number;
  totalCents: number;
}

export function aggregateTransactions(_transactions: CardTransaction[]): Receivable[] {
  throw new Error("Not implemented: aggregateTransactions");
}

export function splitReceivable(_amountCents: number, _rules: SplitRule[]): SplitResult {
  throw new Error("Not implemented: splitReceivable");
}

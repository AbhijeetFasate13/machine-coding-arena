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

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function assertNonEmptyString(value: unknown, name: string): asserts value is string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(`${name} must be a non-empty string`);
  }
}

function assertSafeCents(value: unknown, name: string, allowZero: boolean): asserts value is number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0 ||
    (!allowZero && value === 0)
  ) {
    throw new RangeError(`${name} must be a ${allowZero ? "non-negative" : "positive"} safe integer`);
  }
}

function assertDate(value: unknown): asserts value is string {
  if (typeof value !== "string" || !DATE_RE.test(value)) {
    throw new TypeError("settlementDate must be YYYY-MM-DD");
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new RangeError("settlementDate must be a real calendar date");
  }
}

export function aggregateTransactions(transactions: CardTransaction[]): Receivable[] {
  if (!Array.isArray(transactions)) {
    throw new TypeError("transactions must be an array");
  }
  const seenIds = new Set<string>();
  const groups = new Map<string, Receivable>();

  for (const tx of transactions) {
    if (!tx || typeof tx !== "object") throw new TypeError("transaction must be an object");
    assertNonEmptyString(tx.id, "id");
    assertNonEmptyString(tx.merchantId, "merchantId");
    assertDate(tx.settlementDate);
    assertSafeCents(tx.amountCents, "amountCents", false);
    if (seenIds.has(tx.id)) throw new RangeError(`duplicate transaction id: ${tx.id}`);
    seenIds.add(tx.id);

    const key = `${tx.merchantId}\n${tx.settlementDate}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        merchantId: tx.merchantId,
        settlementDate: tx.settlementDate,
        grossCents: 0,
        transactionIds: [],
      };
      groups.set(key, group);
    }
    group.grossCents += tx.amountCents;
    if (!Number.isSafeInteger(group.grossCents)) {
      throw new RangeError("grossCents overflow");
    }
    group.transactionIds.push(tx.id);
  }

  const result = [...groups.values()];
  for (const group of result) group.transactionIds.sort();
  result.sort((a, b) =>
    a.merchantId < b.merchantId
      ? -1
      : a.merchantId > b.merchantId
        ? 1
        : a.settlementDate < b.settlementDate
          ? -1
          : a.settlementDate > b.settlementDate
            ? 1
            : 0,
  );
  return result;
}

export function splitReceivable(amountCents: number, rules: SplitRule[]): SplitResult {
  assertSafeCents(amountCents, "amountCents", true);
  if (!Array.isArray(rules)) throw new TypeError("rules must be an array");

  const seen = new Set<string>();
  let percentTotal = 0;
  let fixedTotal = 0;
  const lines: SplitLine[] = [];

  for (const rule of rules) {
    if (!rule || typeof rule !== "object") throw new TypeError("rule must be an object");
    assertNonEmptyString(rule.contractId, "contractId");
    if (seen.has(rule.contractId)) throw new RangeError(`duplicate contractId: ${rule.contractId}`);
    seen.add(rule.contractId);

    if (rule.kind === "fixed") {
      assertSafeCents(rule.amountCents, "amountCents", true);
      fixedTotal += rule.amountCents;
      lines.push({ contractId: rule.contractId, amountCents: rule.amountCents });
    } else if (rule.kind === "percent") {
      if (!Number.isInteger(rule.percent) || rule.percent < 0 || rule.percent > 100) {
        throw new RangeError("percent must be an integer between 0 and 100");
      }
      percentTotal += rule.percent;
      const allocated = Math.floor((amountCents * rule.percent) / 100);
      lines.push({ contractId: rule.contractId, amountCents: allocated });
    } else {
      throw new RangeError(`unknown split rule kind: ${(rule as { kind?: unknown }).kind}`);
    }
  }

  if (percentTotal > 100) throw new RangeError("percent rules must not exceed 100% in total");
  const allocatedTotal = lines.reduce((sum, line) => sum + line.amountCents, 0);
  if (!Number.isSafeInteger(allocatedTotal) || allocatedTotal > amountCents) {
    throw new RangeError("split rules allocate more than the receivable");
  }
  void fixedTotal;

  lines.sort((a, b) => (a.contractId < b.contractId ? -1 : a.contractId > b.contractId ? 1 : 0));
  const merchantCents = amountCents - allocatedTotal;
  return { lines, merchantCents, totalCents: amountCents };
}

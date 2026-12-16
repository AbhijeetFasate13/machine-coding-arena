export interface ProductInput {
  id: string;
  name: string;
  category: string;
}

export interface SaleInput {
  id: string;
  productId: string;
  region: string;
  /** UTC epoch milliseconds. */
  soldAt: number;
  quantity: number;
  unitPriceCents: number;
}

export interface SeedData {
  products: ProductInput[];
  sales: SaleInput[];
}

export interface SalesTotals {
  revenueCents: number;
  orderCount: number;
  units: number;
}

export interface ProductLeaderboardEntry {
  productId: string;
  name: string;
  revenueCents: number;
  units: number;
  orderCount: number;
}

export interface ReportQuery {
  from: number;
  to: number;
  region?: string;
  /** Maximum number of matching sale rows this report may scan. */
  limit?: number;
  topK?: number;
}

export interface SalesReport {
  from: number;
  to: number;
  region: string | null;
  totals: SalesTotals;
  topProducts: ProductLeaderboardEntry[];
  rowCount: number;
  limit: number;
  topK: number;
}

export type ReportErrorCode =
  | "INVALID_CONFIG"
  | "INVALID_RECORD"
  | "INVALID_RANGE"
  | "INVALID_FILTER"
  | "INVALID_LIMIT"
  | "ROW_BUDGET_EXCEEDED"
  | "DUPLICATE_ID"
  | "UNKNOWN_PRODUCT"
  | "CLOSED";

export class ReportError extends Error {
  readonly code: ReportErrorCode;
  readonly rowCount?: number;
  readonly limit?: number;

  constructor(
    code: ReportErrorCode,
    message: string,
    details: { rowCount?: number; limit?: number } = {},
  ) {
    super(message);
    this.name = "ReportError";
    this.code = code;
    if (details.rowCount !== undefined) this.rowCount = details.rowCount;
    if (details.limit !== undefined) this.limit = details.limit;
  }
}

export interface SalesReportServiceOptions {
  /** Hard ceiling on the number of sale rows any single report may scan. */
  rowBudget?: number;
}

export class SalesReportService {
  private readonly dbPath: string;
  private readonly rowBudget: number;

  constructor(dbPath: string, options: SalesReportServiceOptions = {}) {
    this.dbPath = dbPath;
    this.rowBudget = options.rowBudget ?? 10_000;
  }

  seed(_data: SeedData): void {
    throw new Error("Not implemented: SalesReportService.seed");
  }

  getReport(_query: ReportQuery): SalesReport {
    throw new Error("Not implemented: SalesReportService.getReport");
  }

  close(): void {
    throw new Error("Not implemented: SalesReportService.close");
  }
}

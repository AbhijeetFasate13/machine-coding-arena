import Database from "better-sqlite3";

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

interface TotalsRow {
  orderCount: number;
  units: number;
  revenueCents: number;
}

interface ProductRow {
  productId: string;
  name: string;
  revenueCents: number;
  units: number;
  orderCount: number;
}

const DEFAULT_ROW_BUDGET = 10_000;
const DEFAULT_TOP_K = 5;
const MAX_TOP_K = 50;
const MAX_ID_LENGTH = 64;
const MAX_REGION_LENGTH = 32;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sales (
    id TEXT PRIMARY KEY,
    productId TEXT NOT NULL REFERENCES products(id),
    region TEXT NOT NULL,
    soldAt INTEGER NOT NULL,
    quantity INTEGER NOT NULL,
    unitPriceCents INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_sales_soldAt ON sales(soldAt);
  CREATE INDEX IF NOT EXISTS idx_sales_region ON sales(region);
`;

function hasControlCharacters(value: string): boolean {
  return /[\u0000-\u001f\u007f]/.test(value);
}

function assertId(value: unknown, label: string): asserts value is string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > MAX_ID_LENGTH ||
    hasControlCharacters(value)
  ) {
    throw new ReportError("INVALID_RECORD", `${label} must be a non-empty string`);
  }
}

function assertName(value: unknown, label: string): asserts value is string {
  if (typeof value !== "string" || value.trim().length === 0 || hasControlCharacters(value)) {
    throw new ReportError("INVALID_RECORD", `${label} must be a non-empty string`);
  }
}

function assertRegion(value: unknown, label: string): asserts value is string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > MAX_REGION_LENGTH ||
    hasControlCharacters(value)
  ) {
    throw new ReportError("INVALID_FILTER", `${label} must be a non-empty string`);
  }
}

function isConstraintError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" && code.startsWith("SQLITE_CONSTRAINT");
}

export class SalesReportService {
  private readonly db: Database.Database;
  private readonly rowBudget: number;
  private closed = false;

  constructor(dbPath: string, options: SalesReportServiceOptions = {}) {
    if (typeof dbPath !== "string" || dbPath.trim().length === 0) {
      throw new ReportError("INVALID_CONFIG", "dbPath must be a non-empty string");
    }
    const rowBudget = options.rowBudget ?? DEFAULT_ROW_BUDGET;
    if (!Number.isSafeInteger(rowBudget) || rowBudget <= 0) {
      throw new ReportError("INVALID_CONFIG", "rowBudget must be a positive integer");
    }

    this.rowBudget = rowBudget;
    this.db = new Database(dbPath);
    this.db.pragma("foreign_keys = ON");
    this.db.exec(SCHEMA);
  }

  seed(data: SeedData): void {
    this.assertOpen();
    if (!data || typeof data !== "object") {
      throw new ReportError("INVALID_RECORD", "seed data must be an object");
    }
    if (!Array.isArray(data.products) || !Array.isArray(data.sales)) {
      throw new ReportError("INVALID_RECORD", "seed data needs products and sales arrays");
    }

    const productIds = new Set<string>();
    for (const product of data.products) {
      if (!product || typeof product !== "object") {
        throw new ReportError("INVALID_RECORD", "each product must be an object");
      }
      assertId(product.id, "product.id");
      assertName(product.name, "product.name");
      assertName(product.category, "product.category");
      if (productIds.has(product.id)) {
        throw new ReportError("DUPLICATE_ID", `duplicate product id ${product.id}`);
      }
      productIds.add(product.id);
    }

    const saleIds = new Set<string>();
    const productExists = this.db.prepare<[string], { present: number }>(
      "SELECT 1 AS present FROM products WHERE id = ?",
    );
    for (const sale of data.sales) {
      if (!sale || typeof sale !== "object") {
        throw new ReportError("INVALID_RECORD", "each sale must be an object");
      }
      assertId(sale.id, "sale.id");
      assertId(sale.productId, "sale.productId");
      assertRegion(sale.region, "sale.region");
      if (!Number.isSafeInteger(sale.soldAt)) {
        throw new ReportError("INVALID_RECORD", "sale.soldAt must be an integer timestamp");
      }
      if (!Number.isSafeInteger(sale.quantity) || sale.quantity <= 0) {
        throw new ReportError("INVALID_RECORD", "sale.quantity must be a positive integer");
      }
      if (!Number.isSafeInteger(sale.unitPriceCents) || sale.unitPriceCents < 0) {
        throw new ReportError("INVALID_RECORD", "sale.unitPriceCents must be a non-negative integer");
      }
      if (saleIds.has(sale.id)) {
        throw new ReportError("DUPLICATE_ID", `duplicate sale id ${sale.id}`);
      }
      saleIds.add(sale.id);

      if (!productIds.has(sale.productId) && !productExists.get(sale.productId)) {
        throw new ReportError("UNKNOWN_PRODUCT", `unknown product ${sale.productId}`);
      }
    }

    const insertProduct = this.db.prepare(
      "INSERT INTO products (id, name, category) VALUES (?, ?, ?)",
    );
    const insertSale = this.db.prepare(
      `INSERT INTO sales (id, productId, region, soldAt, quantity, unitPriceCents)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );

    const write = this.db.transaction(() => {
      for (const product of data.products) {
        insertProduct.run(product.id, product.name, product.category);
      }
      for (const sale of data.sales) {
        insertSale.run(
          sale.id,
          sale.productId,
          sale.region,
          sale.soldAt,
          sale.quantity,
          sale.unitPriceCents,
        );
      }
    });

    try {
      write();
    } catch (error) {
      if (isConstraintError(error)) {
        throw new ReportError("DUPLICATE_ID", "a product or sale id already exists");
      }
      throw error;
    }
  }

  getReport(query: ReportQuery): SalesReport {
    this.assertOpen();
    if (!query || typeof query !== "object") {
      throw new ReportError("INVALID_RANGE", "query must be an object");
    }

    const { from, to } = query;
    if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to)) {
      throw new ReportError("INVALID_RANGE", "from and to must be integer timestamps");
    }
    if (from > to) {
      throw new ReportError("INVALID_RANGE", "from must not be after to");
    }

    let region: string | null = null;
    if (query.region !== undefined) {
      assertRegion(query.region, "region");
      region = query.region;
    }

    const limit = query.limit ?? this.rowBudget;
    if (!Number.isSafeInteger(limit) || limit <= 0 || limit > this.rowBudget) {
      throw new ReportError(
        "INVALID_LIMIT",
        `limit must be a positive integer no greater than ${this.rowBudget}`,
      );
    }

    const topK = query.topK ?? DEFAULT_TOP_K;
    if (!Number.isSafeInteger(topK) || topK < 1 || topK > MAX_TOP_K) {
      throw new ReportError("INVALID_LIMIT", `topK must be an integer between 1 and ${MAX_TOP_K}`);
    }

    const params: Array<number | string> = [from, to];
    if (region !== null) {
      params.push(region);
    }
    const buildWhere = (prefix: string): string => {
      const filters = [`${prefix}soldAt >= ?`, `${prefix}soldAt <= ?`];
      if (region !== null) filters.push(`${prefix}region = ?`);
      return filters.join(" AND ");
    };
    const where = buildWhere("");
    const joinedWhere = buildWhere("s.");

    const countRow = this.db
      .prepare<Array<number | string>, { n: number }>(
        `SELECT COUNT(*) AS n FROM sales WHERE ${where}`,
      )
      .get(...params);
    const rowCount = countRow?.n ?? 0;
    if (rowCount > limit) {
      throw new ReportError(
        "ROW_BUDGET_EXCEEDED",
        `report matched ${rowCount} rows but the limit is ${limit}`,
        { rowCount, limit },
      );
    }

    const totalsRow = this.db
      .prepare<Array<number | string>, TotalsRow>(
        `SELECT COUNT(*) AS orderCount,
                COALESCE(SUM(quantity), 0) AS units,
                COALESCE(SUM(quantity * unitPriceCents), 0) AS revenueCents
         FROM sales
         WHERE ${where}`,
      )
      .get(...params);

    const productRows = this.db
      .prepare<Array<number | string>, ProductRow>(
        `SELECT s.productId AS productId,
                p.name AS name,
                SUM(s.quantity * s.unitPriceCents) AS revenueCents,
                SUM(s.quantity) AS units,
                COUNT(*) AS orderCount
         FROM sales s
         JOIN products p ON p.id = s.productId
         WHERE ${joinedWhere}
         GROUP BY s.productId, p.name
         ORDER BY revenueCents DESC, s.productId ASC
         LIMIT ?`,
      )
      .all(...params, topK);

    return {
      from,
      to,
      region,
      totals: {
        revenueCents: totalsRow?.revenueCents ?? 0,
        orderCount: totalsRow?.orderCount ?? 0,
        units: totalsRow?.units ?? 0,
      },
      topProducts: productRows.map((row) => ({
        productId: row.productId,
        name: row.name,
        revenueCents: row.revenueCents,
        units: row.units,
        orderCount: row.orderCount,
      })),
      rowCount,
      limit,
      topK,
    };
  }

  close(): void {
    if (this.closed) return;
    this.db.close();
    this.closed = true;
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new ReportError("CLOSED", "the sales report service is closed");
    }
  }
}

# Sales Reporting

**Medium · 60 minutes · Build · Parameterized Queries, SQL, Database, Reporting**

Finance wants a self-serve sales report backed by SQLite. Analysts filter by
date range and region, see totals, and get a top-products leaderboard. The
service must stay safe (no SQL injection through filters), stay bounded (a
report may not scan unlimited rows), and keep money in integer cents.

## What you are building

Implement `SalesReportService` in `src/index.ts`. It owns a SQLite database,
loads products and sales through `seed`, and answers `getReport` queries with
SQL aggregates. The constructor takes a database path (`":memory:"` in tests)
and an optional hard ceiling on how many sale rows a single report may scan.

## Public API

```ts
export interface ProductInput { id: string; name: string; category: string }
export interface SaleInput {
  id: string;
  productId: string;
  region: string;
  soldAt: number; // UTC epoch milliseconds
  quantity: number;
  unitPriceCents: number;
}
export interface SeedData { products: ProductInput[]; sales: SaleInput[] }
export interface ReportQuery {
  from: number;
  to: number;
  region?: string;
  limit?: number; // per-query row budget; must not exceed the service budget
  topK?: number;
}
export interface SalesReport {
  from: number;
  to: number;
  region: string | null;
  totals: { revenueCents: number; orderCount: number; units: number };
  topProducts: Array<{
    productId: string;
    name: string;
    revenueCents: number;
    units: number;
    orderCount: number;
  }>;
  rowCount: number;
  limit: number;
  topK: number;
}
export type ReportErrorCode =
  | "INVALID_CONFIG" | "INVALID_RECORD" | "INVALID_RANGE" | "INVALID_FILTER"
  | "INVALID_LIMIT" | "ROW_BUDGET_EXCEEDED" | "DUPLICATE_ID"
  | "UNKNOWN_PRODUCT" | "CLOSED";
export class ReportError extends Error {
  readonly code: ReportErrorCode;
  readonly rowCount?: number;
  readonly limit?: number;
}
export class SalesReportService {
  constructor(dbPath: string, options?: { rowBudget?: number });
  seed(data: SeedData): void;
  getReport(query: ReportQuery): SalesReport;
  close(): void;
}
```

## Requirements

### Reporting

- The date range is inclusive on both ends: `from <= soldAt <= to`.
- With no `region`, all regions are aggregated and `region` in the report is
  `null`. With a region, only exact matches count.
- `totals.revenueCents` is `sum(quantity * unitPriceCents)` in integer cents;
  `orderCount` counts sale rows; `units` sums quantities.
- `topProducts` is ordered by revenue descending, ties broken by `productId`
  ascending, and truncated to `topK` (default 10). Each entry carries its own
  revenue, units, and order count.
- `rowCount` is the number of sale rows matching the range/region filters.
- An empty match returns zeroed totals and an empty leaderboard, not an error.

### Row budget

- The constructor `rowBudget` defaults to 10_000 and must be a positive integer.
- A query `limit`, when given, must be a positive integer no greater than the
  service budget; otherwise `INVALID_LIMIT`. `topK` defaults to 10 and must be
  a positive integer no greater than 100.
- If `rowCount` exceeds the effective limit, throw `ROW_BUDGET_EXCEEDED` with
  `rowCount` and `limit` fields populated.

### Validation and safety

- `from`/`to` must be finite numbers with `from <= to`, else `INVALID_RANGE`.
- A malformed `region` (non-string, empty, or over 64 characters) throws
  `INVALID_FILTER`. Region values are always bound as SQL parameters: a string
  like `' OR 1=1 --` is matched literally and simply returns no rows.
- `seed` validates every record (non-empty ids/names, non-negative integer
  quantities and prices) and is atomic: a failed batch inserts nothing.
  Duplicate product/sale ids throw `DUPLICATE_ID`; a sale for an unknown
  product throws `UNKNOWN_PRODUCT`.
- All queries use parameterized SQL. Never interpolate user input.
- `close()` releases the database; calling it twice is fine. Any use after
  close throws `CLOSED`. Data persisted to a file path survives close/reopen.

## Examples

```ts
const service = new SalesReportService(":memory:");
service.seed({
  products: [{ id: "p1", name: "Kettle", category: "Kitchen" }],
  sales: [{ id: "s1", productId: "p1", region: "EU", soldAt: 100, quantity: 2, unitPriceCents: 5000 }],
});
service.getReport({ from: 0, to: 200 });
// totals: { revenueCents: 10000, orderCount: 1, units: 2 }
service.close();
```

## Constraints

- SQLite via `better-sqlite3`; no other dependencies, no network.
- Money stays in integer cents end to end.
- Deterministic ordering everywhere; no `localeCompare`.
- Close the database in tests (`afterEach`) and use temp directories for
  file-backed tests.

## Running the tests

```bash
mc test sales-reporting
```

Reference solution: `mc test sales-reporting --solution`.

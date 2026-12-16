import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ReportError,
  SalesReportService,
  type ReportErrorCode,
  type ReportQuery,
  type SeedData,
} from "../src/index.js";

const SEED: SeedData = {
  products: [
    { id: "p1", name: "Espresso Machine", category: "Kitchen" },
    { id: "p2", name: "Grinder", category: "Kitchen" },
    { id: "p3", name: "Kettle", category: "Kitchen" },
  ],
  sales: [
    { id: "s1", productId: "p1", region: "EU", soldAt: 100, quantity: 2, unitPriceCents: 50_000 },
    { id: "s2", productId: "p1", region: "US", soldAt: 200, quantity: 1, unitPriceCents: 50_000 },
    { id: "s3", productId: "p2", region: "EU", soldAt: 200, quantity: 3, unitPriceCents: 10_000 },
    { id: "s4", productId: "p3", region: "EU", soldAt: 300, quantity: 5, unitPriceCents: 2_000 },
  ],
};

const openServices: SalesReportService[] = [];
const tempDirectories: string[] = [];

function make(options?: { rowBudget?: number }): SalesReportService {
  const service = new SalesReportService(":memory:", options);
  openServices.push(service);
  return service;
}

function capture(fn: () => unknown): ReportError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ReportError);
    return error as ReportError;
  }
  throw new Error("expected the call to throw a ReportError");
}

function codeOf(fn: () => unknown): ReportErrorCode {
  return capture(fn).code;
}

afterEach(async () => {
  while (openServices.length > 0) {
    openServices.pop()?.close();
  }
  while (tempDirectories.length > 0) {
    const directory = tempDirectories.pop();
    if (directory) await rm(directory, { recursive: true, force: true });
  }
});

describe("SalesReportService — reporting", () => {
  it("returns totals, top products, and metadata for a region", () => {
    const service = make();
    service.seed(SEED);

    expect(service.getReport({ from: 100, to: 300, region: "EU" })).toEqual({
      from: 100,
      to: 300,
      region: "EU",
      totals: { revenueCents: 140_000, orderCount: 3, units: 10 },
      topProducts: [
        {
          productId: "p1",
          name: "Espresso Machine",
          revenueCents: 100_000,
          units: 2,
          orderCount: 1,
        },
        {
          productId: "p2",
          name: "Grinder",
          revenueCents: 30_000,
          units: 3,
          orderCount: 1,
        },
        {
          productId: "p3",
          name: "Kettle",
          revenueCents: 10_000,
          units: 5,
          orderCount: 1,
        },
      ],
      rowCount: 3,
      limit: 10_000,
      topK: 5,
    });
  });

  it("aggregates every region when no filter is given", () => {
    const service = make();
    service.seed(SEED);

    const report = service.getReport({ from: 100, to: 300 });
    expect(report.region).toBeNull();
    expect(report.totals).toEqual({ revenueCents: 190_000, orderCount: 4, units: 11 });
    expect(report.topProducts.map((product) => product.productId)).toEqual([
      "p1",
      "p2",
      "p3",
    ]);
    expect(report.topProducts[0]).toMatchObject({ revenueCents: 150_000, units: 3 });
    expect(report.rowCount).toBe(4);
  });

  it("treats the date range as inclusive on both ends", () => {
    const service = make();
    service.seed(SEED);

    expect(service.getReport({ from: 200, to: 200 }).totals).toEqual({
      revenueCents: 80_000,
      orderCount: 2,
      units: 4,
    });
    expect(service.getReport({ from: 100, to: 100 }).totals.revenueCents).toBe(100_000);
    expect(service.getReport({ from: 0, to: 99 }).totals).toEqual({
      revenueCents: 0,
      orderCount: 0,
      units: 0,
    });
    expect(service.getReport({ from: 301, to: 400 }).rowCount).toBe(0);
  });

  it("returns an empty report when nothing matches", () => {
    const service = make();
    service.seed(SEED);

    expect(service.getReport({ from: 1_000, to: 2_000, region: "APAC" })).toEqual({
      from: 1_000,
      to: 2_000,
      region: "APAC",
      totals: { revenueCents: 0, orderCount: 0, units: 0 },
      topProducts: [],
      rowCount: 0,
      limit: 10_000,
      topK: 5,
    });
  });

  it("limits top products and breaks revenue ties by product id", () => {
    const service = make();
    service.seed({
      products: [...SEED.products, { id: "p4", name: "Blender", category: "Kitchen" }],
      sales: [
        ...SEED.sales,
        { id: "s5", productId: "p4", region: "EU", soldAt: 250, quantity: 5, unitPriceCents: 2_000 },
      ],
    });

    const tied = service.getReport({ from: 250, to: 300, region: "EU", topK: 5 });
    expect(tied.topProducts.map((product) => product.productId)).toEqual(["p3", "p4"]);

    const topOne = service.getReport({ from: 250, to: 300, region: "EU", topK: 1 });
    expect(topOne.topProducts).toHaveLength(1);
    expect(topOne.topProducts[0]).toMatchObject({ productId: "p3", revenueCents: 10_000 });

    const topTwo = service.getReport({ from: 100, to: 300, region: "EU", topK: 2 });
    expect(topTwo.topProducts.map((product) => product.productId)).toEqual(["p1", "p2"]);
  });

  it("computes revenue with integer cents for large quantities", () => {
    const service = make();
    service.seed({
      products: [{ id: "bulk", name: "Bulk Widget", category: "Industrial" }],
      sales: [
        {
          id: "large-1",
          productId: "bulk",
          region: "EU",
          soldAt: 10,
          quantity: 1_000_000,
          unitPriceCents: 9_999,
        },
        {
          id: "large-2",
          productId: "bulk",
          region: "US",
          soldAt: 20,
          quantity: 2,
          unitPriceCents: 12_345,
        },
      ],
    });

    const report = service.getReport({ from: 0, to: 100 });
    expect(report.totals.revenueCents).toBe(9_999_000_000 + 24_690);
    expect(report.totals.units).toBe(1_000_002);
    expect(report.totals.orderCount).toBe(2);
    expect(report.topProducts[0].revenueCents).toBe(9_999_000_000 + 24_690);
  });
});

describe("SalesReportService — row budget and filters", () => {
  it("throws when matching rows exceed the service row budget", () => {
    const service = make({ rowBudget: 3 });
    service.seed(SEED);

    const error = capture(() => service.getReport({ from: 100, to: 300 }));
    expect(error.code).toBe("ROW_BUDGET_EXCEEDED");
    expect(error.rowCount).toBe(4);
    expect(error.limit).toBe(3);

    const filtered = service.getReport({ from: 100, to: 300, region: "US" });
    expect(filtered.rowCount).toBe(1);
    expect(filtered.totals.revenueCents).toBe(50_000);
  });

  it("honours a per-query limit below the service budget", () => {
    const service = make();
    service.seed(SEED);

    expect(codeOf(() => service.getReport({ from: 100, to: 300, limit: 2 }))).toBe(
      "ROW_BUDGET_EXCEEDED",
    );
    expect(service.getReport({ from: 100, to: 300, limit: 4 }).rowCount).toBe(4);
    expect(service.getReport({ from: 100, to: 300, region: "EU", limit: 3 }).rowCount).toBe(3);

    const error = capture(() => service.getReport({ from: 100, to: 300, limit: 1 }));
    expect(error).toMatchObject({ code: "ROW_BUDGET_EXCEEDED", rowCount: 4, limit: 1 });
  });

  it("validates limit and topK", () => {
    const service = make({ rowBudget: 10 });
    service.seed(SEED);

    expect(codeOf(() => service.getReport({ from: 0, to: 100, limit: 0 }))).toBe(
      "INVALID_LIMIT",
    );
    expect(codeOf(() => service.getReport({ from: 0, to: 100, limit: 11 }))).toBe(
      "INVALID_LIMIT",
    );
    expect(codeOf(() => service.getReport({ from: 0, to: 100, limit: 1.5 }))).toBe(
      "INVALID_LIMIT",
    );
    expect(codeOf(() => service.getReport({ from: 0, to: 100, topK: 0 }))).toBe(
      "INVALID_LIMIT",
    );
    expect(codeOf(() => service.getReport({ from: 0, to: 100, topK: 51 }))).toBe(
      "INVALID_LIMIT",
    );
    expect(codeOf(() => service.getReport({ from: 0, to: 100, topK: 2.5 }))).toBe(
      "INVALID_LIMIT",
    );
  });

  it("validates the date range", () => {
    const service = make();
    service.seed(SEED);

    expect(codeOf(() => service.getReport({ from: 300, to: 200 }))).toBe("INVALID_RANGE");
    expect(codeOf(() => service.getReport({ from: 0.5, to: 200 }))).toBe("INVALID_RANGE");
    expect(codeOf(() => service.getReport({ from: 0, to: Number.NaN }))).toBe(
      "INVALID_RANGE",
    );
    expect(
      codeOf(() => service.getReport(null as unknown as ReportQuery)),
    ).toBe("INVALID_RANGE");
  });

  it("rejects malformed region filters", () => {
    const service = make();
    service.seed(SEED);

    expect(codeOf(() => service.getReport({ from: 0, to: 300, region: "" }))).toBe(
      "INVALID_FILTER",
    );
    expect(
      codeOf(() => service.getReport({ from: 0, to: 300, region: "A".repeat(33) })),
    ).toBe("INVALID_FILTER");
    expect(
      codeOf(() => service.getReport({ from: 0, to: 300, region: "EU\n" })),
    ).toBe("INVALID_FILTER");

    // A syntactically valid region that matches nothing is not an error.
    expect(service.getReport({ from: 0, to: 300, region: "EU " }).rowCount).toBe(0);
  });

  it("treats SQL injection attempts as literal filter values", () => {
    const service = make();
    service.seed(SEED);

    for (const region of ["EU' OR '1'='1", "EU'; DROP TABLE sales; --", 'EU" OR 1=1 --']) {
      const report = service.getReport({ from: 0, to: 300, region });
      expect(report.rowCount).toBe(0);
      expect(report.totals).toEqual({ revenueCents: 0, orderCount: 0, units: 0 });
      expect(report.topProducts).toEqual([]);
    }

    // The tables are still intact and the data is untouched.
    expect(service.getReport({ from: 0, to: 300, region: "EU" }).rowCount).toBe(3);
    expect(service.getReport({ from: 0, to: 300 }).rowCount).toBe(4);
  });
});

describe("SalesReportService — seeding and lifecycle", () => {
  it("validates seed records and rolls back a failed batch", () => {
    const service = make();
    service.seed(SEED);

    expect(
      codeOf(() =>
        service.seed({
          products: [
            { id: "p9", name: "New", category: "Kitchen" },
            { id: "p1", name: "Existing", category: "Kitchen" },
          ],
          sales: [],
        }),
      ),
    ).toBe("DUPLICATE_ID");

    // p9 was rolled back, so re-seeding it succeeds.
    service.seed({ products: [{ id: "p9", name: "New", category: "Kitchen" }], sales: [] });

    expect(
      codeOf(() =>
        service.seed({
          products: [{ id: "p1", name: "Duplicate", category: "Kitchen" }],
          sales: [],
        }),
      ),
    ).toBe("DUPLICATE_ID");

    expect(
      codeOf(() =>
        service.seed({
          products: [],
          sales: [
            {
              id: "s9",
              productId: "missing",
              region: "EU",
              soldAt: 0,
              quantity: 1,
              unitPriceCents: 1,
            },
          ],
        }),
      ),
    ).toBe("UNKNOWN_PRODUCT");

    expect(
      codeOf(() =>
        service.seed({
          products: [],
          sales: [
            { id: "s1", productId: "p1", region: "EU", soldAt: 0, quantity: 1, unitPriceCents: 1 },
          ],
        }),
      ),
    ).toBe("DUPLICATE_ID");

    expect(
      codeOf(() =>
        service.seed({
          products: [],
          sales: [
            { id: "s10", productId: "p1", region: "EU", soldAt: 0, quantity: 0, unitPriceCents: 1 },
          ],
        }),
      ),
    ).toBe("INVALID_RECORD");

    expect(
      codeOf(() =>
        service.seed({
          products: [],
          sales: [
            {
              id: "s11",
              productId: "p1",
              region: "EU",
              soldAt: 1.5,
              quantity: 1,
              unitPriceCents: 1,
            },
          ],
        }),
      ),
    ).toBe("INVALID_RECORD");

    expect(service.getReport({ from: 0, to: 1000 }).rowCount).toBe(4);
  });

  it("rejects use after close and tolerates a repeated close", () => {
    const service = make();
    service.seed(SEED);
    service.close();
    service.close();

    expect(codeOf(() => service.getReport({ from: 0, to: 300 }))).toBe("CLOSED");
    expect(codeOf(() => service.seed({ products: [], sales: [] }))).toBe("CLOSED");
  });

  it("persists data across a close and reopen", async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), "mc-sales-reporting-"));
    tempDirectories.push(directory);
    const dbPath = path.join(directory, "sales.sqlite");

    const first = new SalesReportService(dbPath);
    first.seed(SEED);
    first.close();

    const second = new SalesReportService(dbPath);
    openServices.push(second);
    try {
      const report = second.getReport({ from: 100, to: 300, region: "EU" });
      expect(report.totals).toEqual({ revenueCents: 140_000, orderCount: 3, units: 10 });
      expect(report.topProducts.map((product) => product.productId)).toEqual([
        "p1",
        "p2",
        "p3",
      ]);
    } finally {
      second.close();
    }
  });
});

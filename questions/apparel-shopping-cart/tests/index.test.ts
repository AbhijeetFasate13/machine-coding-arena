import { describe, expect, it } from "vitest";
import {
  ShoppingCart,
  type CatalogVariant,
  type DiscountCode,
} from "../src/index.js";

const CATALOG: CatalogVariant[] = [
  {
    variantId: "tee-black-s",
    productId: "tee",
    productName: "Everyday Tee",
    size: "S",
    color: "black",
    priceCents: 2500,
    stock: 3,
  },
  {
    variantId: "tee-black-m",
    productId: "tee",
    productName: "Everyday Tee",
    size: "M",
    color: "black",
    priceCents: 2500,
    stock: 5,
  },
  {
    variantId: "hoodie-sand-m",
    productId: "hoodie",
    productName: "Cloud Hoodie",
    size: "M",
    color: "sand",
    priceCents: 6400,
    stock: 2,
  },
  {
    variantId: "socks-white-one",
    productId: "socks",
    productName: "Rib Socks",
    size: "one",
    color: "white",
    priceCents: 900,
    stock: 10,
  },
  {
    variantId: "max-price",
    productId: "limited",
    productName: "Limited Piece",
    size: "M",
    color: "gold",
    priceCents: Number.MAX_SAFE_INTEGER,
    stock: 2,
  },
];

const DISCOUNTS: DiscountCode[] = [
  { code: "SAVE10", kind: "percent", value: 10 },
  { code: "FIVEOFF", kind: "fixed", value: 500 },
  { code: "BIG", kind: "fixed", value: 100_000 },
];

function createCart(discounts: DiscountCode[] = DISCOUNTS): ShoppingCart {
  return new ShoppingCart(CATALOG, discounts);
}

function variant(overrides: Partial<CatalogVariant>): CatalogVariant {
  return {
    variantId: "variant-1",
    productId: "product-1",
    productName: "Product",
    size: "M",
    color: "black",
    priceCents: 1000,
    stock: 5,
    ...overrides,
  };
}

describe("ShoppingCart — adding and ordering", () => {
  it("adds lines and reports detached line details", () => {
    const cart = createCart();

    const tee = cart.addItem("tee-black-s", 2);
    expect(tee).toEqual({
      variantId: "tee-black-s",
      productId: "tee",
      productName: "Everyday Tee",
      size: "S",
      color: "black",
      unitPriceCents: 2500,
      quantity: 2,
      lineTotalCents: 5000,
    });

    cart.addItem("hoodie-sand-m");
    expect(cart.getItems().map((line) => line.variantId)).toEqual([
      "tee-black-s",
      "hoodie-sand-m",
    ]);
    expect(cart.getSnapshot()).toMatchObject({
      subtotalCents: 11_400,
      discountCents: 0,
      totalCents: 11_400,
      discountCode: null,
    });
  });

  it("merges duplicate adds without reordering the cart", () => {
    const cart = createCart();

    cart.addItem("tee-black-s", 1);
    cart.addItem("hoodie-sand-m", 1);
    const merged = cart.addItem("tee-black-s", 2);

    expect(merged.quantity).toBe(3);
    expect(merged.lineTotalCents).toBe(7500);
    expect(cart.getItems().map((line) => line.variantId)).toEqual([
      "tee-black-s",
      "hoodie-sand-m",
    ]);
    expect(cart.getItems()[0]?.quantity).toBe(3);
    expect(cart.getSnapshot().totalCents).toBe(13_900);
  });

  it("rejects adds beyond stock and leaves the cart unchanged", () => {
    const cart = createCart();
    cart.addItem("tee-black-s", 2);

    expect(() => cart.addItem("tee-black-s", 2)).toThrow(RangeError);
    expect(cart.getItems()).toHaveLength(1);
    expect(cart.getItems()[0]?.quantity).toBe(2);

    cart.addItem("tee-black-s");
    expect(cart.getItems()[0]?.quantity).toBe(3);
    expect(() => cart.addItem("tee-black-s")).toThrow(RangeError);
    expect(cart.getItems()[0]?.quantity).toBe(3);
  });

  it("removes lines and appends re-added variants at the end", () => {
    const cart = createCart();
    cart.addItem("tee-black-s");
    cart.addItem("hoodie-sand-m");

    cart.removeItem("tee-black-s");
    expect(cart.getItems().map((line) => line.variantId)).toEqual([
      "hoodie-sand-m",
    ]);

    expect(() => cart.removeItem("socks-white-one")).not.toThrow();

    cart.addItem("tee-black-s", 2);
    expect(cart.getItems().map((line) => line.variantId)).toEqual([
      "hoodie-sand-m",
      "tee-black-s",
    ]);
    expect(cart.getItems()[1]?.quantity).toBe(2);
  });
});

describe("ShoppingCart — updating quantities", () => {
  it("sets an absolute quantity and recalculates the line total", () => {
    const cart = createCart();
    cart.addItem("tee-black-s", 1);

    const updated = cart.updateQuantity("tee-black-s", 3);
    expect(updated.quantity).toBe(3);
    expect(updated.lineTotalCents).toBe(7500);
    expect(cart.getTotalCents()).toBe(7500);
  });

  it("rejects updates beyond stock or for missing lines", () => {
    const cart = createCart();
    cart.addItem("tee-black-s", 2);

    expect(() => cart.updateQuantity("tee-black-s", 4)).toThrow(RangeError);
    expect(cart.getItems()[0]?.quantity).toBe(2);

    expect(() => cart.updateQuantity("hoodie-sand-m", 1)).toThrow(RangeError);
    expect(cart.getItems()).toHaveLength(1);
  });

  it("rejects invalid quantities for add and update", () => {
    const cart = createCart();
    cart.addItem("tee-black-s");

    for (const quantity of [0, -1, 1.5, Number.NaN]) {
      expect(() => cart.addItem("tee-black-s", quantity)).toThrow(RangeError);
      expect(() => cart.updateQuantity("tee-black-s", quantity)).toThrow(
        RangeError,
      );
    }
    expect(cart.getItems()[0]?.quantity).toBe(1);
  });

  it("rejects unknown variants and invalid identifiers", () => {
    const cart = createCart();

    expect(() => cart.addItem("missing-variant")).toThrow(RangeError);
    expect(() => cart.addItem("")).toThrow(TypeError);
    expect(() => cart.updateQuantity("missing-variant", 1)).toThrow(RangeError);
    expect(() => cart.removeItem("")).toThrow(TypeError);
    expect(cart.getItems()).toEqual([]);
  });

  it("rejects line totals that cannot be represented safely", () => {
    const cart = createCart();

    expect(() => cart.addItem("max-price", 2)).toThrow(RangeError);
    expect(cart.getItems()).toEqual([]);

    cart.addItem("max-price", 1);
    expect(() => cart.updateQuantity("max-price", 2)).toThrow(RangeError);
    expect(cart.getItems()[0]?.quantity).toBe(1);
  });
});

describe("ShoppingCart — totals and discounts", () => {
  it("sums integer cents across multiple lines", () => {
    const cart = createCart();
    cart.addItem("hoodie-sand-m", 2);
    cart.addItem("socks-white-one", 3);
    cart.addItem("tee-black-m");

    expect(cart.getSnapshot()).toMatchObject({
      subtotalCents: 18_000,
      discountCents: 0,
      totalCents: 18_000,
    });
    expect(cart.getTotalCents()).toBe(18_000);
  });

  it("applies a percent discount with floor rounding", () => {
    const cart = createCart();
    cart.addItem("tee-black-s", 1);
    cart.addItem("socks-white-one", 1);
    cart.addItem("tee-black-m", 1);

    cart.applyDiscount("SAVE10");
    expect(cart.getSnapshot()).toMatchObject({
      subtotalCents: 5900,
      discountCents: 590,
      totalCents: 5310,
      discountCode: "SAVE10",
    });

    cart.updateQuantity("socks-white-one", 2);
    expect(cart.getSnapshot()).toMatchObject({
      subtotalCents: 6800,
      discountCents: 680,
      totalCents: 6120,
    });
  });

  it("caps a fixed discount at the subtotal and can be cleared", () => {
    const cart = createCart();
    cart.addItem("tee-black-s");

    cart.applyDiscount("BIG");
    expect(cart.getSnapshot()).toMatchObject({
      subtotalCents: 2500,
      discountCents: 2500,
      totalCents: 0,
      discountCode: "BIG",
    });

    cart.applyDiscount(null);
    expect(cart.getSnapshot()).toMatchObject({
      discountCents: 0,
      totalCents: 2500,
      discountCode: null,
    });
  });

  it("keeps the previous discount when a new code is rejected", () => {
    const cart = createCart();
    cart.addItem("tee-black-s");
    cart.applyDiscount("FIVEOFF");

    expect(() => cart.applyDiscount("NOPE")).toThrow(RangeError);
    expect(cart.getSnapshot()).toMatchObject({
      discountCode: "FIVEOFF",
      discountCents: 500,
      totalCents: 2000,
    });

    expect(() => cart.applyDiscount("")).toThrow(TypeError);
    expect(cart.getSnapshot().discountCode).toBe("FIVEOFF");
  });

  it("reports zero totals for an empty cart", () => {
    const cart = createCart();

    expect(cart.getItems()).toEqual([]);
    expect(cart.getTotalCents()).toBe(0);
    expect(cart.getSnapshot()).toEqual({
      items: [],
      subtotalCents: 0,
      discountCents: 0,
      totalCents: 0,
      discountCode: null,
    });
  });
});

describe("ShoppingCart — isolation and configuration", () => {
  it("returns snapshots that cannot mutate the cart", () => {
    const cart = createCart();
    cart.addItem("tee-black-s", 1);
    cart.applyDiscount("SAVE10");

    const snapshot = cart.getSnapshot();
    snapshot.items[0]!.quantity = 99;
    snapshot.items[0]!.lineTotalCents = 1;
    snapshot.items.push({
      variantId: "fake",
      productId: "fake",
      productName: "Fake",
      size: "S",
      color: "black",
      unitPriceCents: 1,
      quantity: 1,
      lineTotalCents: 1,
    });
    snapshot.subtotalCents = 1;
    snapshot.totalCents = 1;

    expect(cart.getItems()).toHaveLength(1);
    expect(cart.getItems()[0]?.quantity).toBe(1);
    expect(cart.getSnapshot()).toMatchObject({
      subtotalCents: 2500,
      discountCents: 250,
      totalCents: 2250,
    });
  });

  it("returns item lists that cannot mutate the cart", () => {
    const cart = createCart();
    cart.addItem("tee-black-s", 2);

    const items = cart.getItems();
    items[0]!.quantity = 100;
    items.length = 0;

    expect(cart.getItems()).toHaveLength(1);
    expect(cart.getItems()[0]?.quantity).toBe(2);
    expect(cart.getTotalCents()).toBe(5000);
  });

  it("validates the catalog", () => {
    expect(() => new ShoppingCart([variant({ variantId: "" })])).toThrow(
      TypeError,
    );
    expect(() => new ShoppingCart([variant({ productName: "" })])).toThrow(
      TypeError,
    );
    expect(() => new ShoppingCart([variant({ priceCents: 0 })])).toThrow(
      RangeError,
    );
    expect(() => new ShoppingCart([variant({ priceCents: 10.5 })])).toThrow(
      RangeError,
    );
    expect(() => new ShoppingCart([variant({ stock: -1 })])).toThrow(
      RangeError,
    );
    expect(() =>
      new ShoppingCart([
        variant({ variantId: "duplicate" }),
        variant({ variantId: "duplicate" }),
      ]),
    ).toThrow(RangeError);
  });

  it("validates discount code configuration", () => {
    expect(
      () => new ShoppingCart(CATALOG, [{ code: "P", kind: "percent", value: 0 }]),
    ).toThrow(RangeError);
    expect(
      () =>
        new ShoppingCart(CATALOG, [{ code: "P", kind: "percent", value: 101 }]),
    ).toThrow(RangeError);
    expect(
      () => new ShoppingCart(CATALOG, [{ code: "F", kind: "fixed", value: 0 }]),
    ).toThrow(RangeError);
    expect(
      () =>
        new ShoppingCart(CATALOG, [
          { code: "X", kind: "bogus" as unknown as "percent", value: 10 },
        ]),
    ).toThrow(RangeError);
    expect(
      () =>
        new ShoppingCart(CATALOG, [
          { code: "SAME", kind: "percent", value: 10 },
          { code: "SAME", kind: "fixed", value: 100 },
        ]),
    ).toThrow(RangeError);
  });
});

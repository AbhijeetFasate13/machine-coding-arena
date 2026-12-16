export interface CatalogVariant {
  variantId: string;
  productId: string;
  productName: string;
  size: string;
  color: string;
  /** Unit price in integer cents. */
  priceCents: number;
  /** Units available for sale. */
  stock: number;
}

export interface DiscountCode {
  code: string;
  kind: "percent" | "fixed";
  /** Percent in 1..100, or a fixed number of cents. */
  value: number;
}

export interface CartLine {
  variantId: string;
  productId: string;
  productName: string;
  size: string;
  color: string;
  unitPriceCents: number;
  quantity: number;
  lineTotalCents: number;
}

export interface CartSnapshot {
  items: CartLine[];
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  discountCode: string | null;
}

interface CartEntry {
  variantId: string;
  quantity: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertNonEmptyString(value: unknown, label: string): asserts value is string {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`${label} must be a non-empty string`);
  }
}

function assertPositiveInteger(value: unknown, label: string): asserts value is number {
  if (!Number.isSafeInteger(value) || (value as number) <= 0) {
    throw new RangeError(`${label} must be a positive safe integer`);
  }
}

function assertNonNegativeInteger(
  value: unknown,
  label: string,
): asserts value is number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) {
    throw new RangeError(`${label} must be a non-negative safe integer`);
  }
}

export class ShoppingCart {
  private readonly catalog: Map<string, CatalogVariant>;
  private readonly discountCodes: Map<string, DiscountCode>;
  private readonly entries = new Map<string, CartEntry>();
  private discountCode: string | null = null;

  constructor(catalog: CatalogVariant[], discountCodes: DiscountCode[] = []) {
    this.catalog = validateCatalog(catalog);
    this.discountCodes = validateDiscounts(discountCodes);
  }

  addItem(variantId: string, quantity = 1): CartLine {
    assertNonEmptyString(variantId, "variantId");
    assertPositiveInteger(quantity, "quantity");

    const variant = this.requireVariant(variantId);
    const existing = this.entries.get(variantId);
    const nextQuantity = (existing?.quantity ?? 0) + quantity;
    this.assertQuantityAllowed(variant, nextQuantity);

    const nextEntries = new Map(this.entries);
    nextEntries.set(variantId, { variantId, quantity: nextQuantity });
    this.assertSubtotalSafe(nextEntries);

    this.entries.set(variantId, { variantId, quantity: nextQuantity });
    return toLine(variant, nextQuantity);
  }

  updateQuantity(variantId: string, quantity: number): CartLine {
    assertNonEmptyString(variantId, "variantId");
    assertPositiveInteger(quantity, "quantity");

    if (!this.entries.has(variantId)) {
      throw new RangeError(`variant is not in the cart: ${variantId}`);
    }

    const variant = this.requireVariant(variantId);
    this.assertQuantityAllowed(variant, quantity);

    const nextEntries = new Map(this.entries);
    nextEntries.set(variantId, { variantId, quantity });
    this.assertSubtotalSafe(nextEntries);

    this.entries.set(variantId, { variantId, quantity });
    return toLine(variant, quantity);
  }

  removeItem(variantId: string): void {
    assertNonEmptyString(variantId, "variantId");
    this.entries.delete(variantId);
  }

  getItems(): CartLine[] {
    return Array.from(this.entries.values(), (entry) => {
      const variant = this.requireVariant(entry.variantId);
      return toLine(variant, entry.quantity);
    });
  }

  getTotalCents(): number {
    return this.getSnapshot().totalCents;
  }

  applyDiscount(code: string | null): void {
    if (code === null) {
      this.discountCode = null;
      return;
    }
    assertNonEmptyString(code, "code");
    if (!this.discountCodes.has(code)) {
      throw new RangeError(`unknown discount code: ${code}`);
    }
    this.discountCode = code;
  }

  getSnapshot(): CartSnapshot {
    const items = this.getItems();
    const subtotalCents = items.reduce(
      (total, line) => total + line.lineTotalCents,
      0,
    );
    const discountCents = this.calculateDiscount(subtotalCents);

    return {
      items,
      subtotalCents,
      discountCents,
      totalCents: subtotalCents - discountCents,
      discountCode: this.discountCode,
    };
  }

  private requireVariant(variantId: string): CatalogVariant {
    const variant = this.catalog.get(variantId);
    if (!variant) {
      throw new RangeError(`unknown variant: ${variantId}`);
    }
    return variant;
  }

  private assertQuantityAllowed(
    variant: CatalogVariant,
    quantity: number,
  ): void {
    if (quantity > variant.stock) {
      throw new RangeError(
        `quantity ${quantity} exceeds stock ${variant.stock} for ${variant.variantId}`,
      );
    }
    if (!Number.isSafeInteger(variant.priceCents * quantity)) {
      throw new RangeError(`line total for ${variant.variantId} is too large`);
    }
  }

  private assertSubtotalSafe(entries: Map<string, CartEntry>): void {
    let subtotal = 0;
    for (const entry of entries.values()) {
      const variant = this.requireVariant(entry.variantId);
      subtotal += variant.priceCents * entry.quantity;
      if (!Number.isSafeInteger(subtotal)) {
        throw new RangeError("cart subtotal is too large");
      }
    }
  }

  private calculateDiscount(subtotalCents: number): number {
    if (this.discountCode === null) return 0;
    const discount = this.discountCodes.get(this.discountCode);
    if (!discount) return 0;

    if (discount.kind === "percent") {
      return Number((BigInt(subtotalCents) * BigInt(discount.value)) / 100n);
    }
    return Math.min(discount.value, subtotalCents);
  }
}

function toLine(variant: CatalogVariant, quantity: number): CartLine {
  return {
    variantId: variant.variantId,
    productId: variant.productId,
    productName: variant.productName,
    size: variant.size,
    color: variant.color,
    unitPriceCents: variant.priceCents,
    quantity,
    lineTotalCents: variant.priceCents * quantity,
  };
}

function validateCatalog(catalog: CatalogVariant[]): Map<string, CatalogVariant> {
  if (!Array.isArray(catalog)) {
    throw new TypeError("catalog must be an array");
  }

  const variants = new Map<string, CatalogVariant>();
  for (const raw of catalog as unknown[]) {
    if (!isRecord(raw)) {
      throw new TypeError("catalog entries must be objects");
    }
    assertNonEmptyString(raw.variantId, "variantId");
    assertNonEmptyString(raw.productId, "productId");
    assertNonEmptyString(raw.productName, "productName");
    assertNonEmptyString(raw.size, "size");
    assertNonEmptyString(raw.color, "color");
    assertPositiveInteger(raw.priceCents, "priceCents");
    assertNonNegativeInteger(raw.stock, "stock");

    if (variants.has(raw.variantId)) {
      throw new RangeError(`duplicate variantId: ${raw.variantId}`);
    }
    variants.set(raw.variantId, {
      variantId: raw.variantId,
      productId: raw.productId,
      productName: raw.productName,
      size: raw.size,
      color: raw.color,
      priceCents: raw.priceCents,
      stock: raw.stock,
    });
  }
  return variants;
}

function validateDiscounts(codes: DiscountCode[]): Map<string, DiscountCode> {
  if (!Array.isArray(codes)) {
    throw new TypeError("discountCodes must be an array");
  }

  const discounts = new Map<string, DiscountCode>();
  for (const raw of codes as unknown[]) {
    if (!isRecord(raw)) {
      throw new TypeError("discount codes must be objects");
    }
    assertNonEmptyString(raw.code, "code");

    if (raw.kind !== "percent" && raw.kind !== "fixed") {
      throw new RangeError(`unknown discount kind: ${String(raw.kind)}`);
    }
    assertPositiveInteger(raw.value, "discount value");
    if (raw.kind === "percent" && raw.value > 100) {
      throw new RangeError("percent discount must be between 1 and 100");
    }
    if (discounts.has(raw.code)) {
      throw new RangeError(`duplicate discount code: ${raw.code}`);
    }
    discounts.set(raw.code, {
      code: raw.code,
      kind: raw.kind,
      value: raw.value,
    });
  }
  return discounts;
}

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

export class ShoppingCart {
  private readonly catalog: Map<string, CatalogVariant>;
  private readonly discountCodes: Map<string, DiscountCode>;

  constructor(catalog: CatalogVariant[], discountCodes: DiscountCode[] = []) {
    this.catalog = new Map(catalog.map((variant) => [variant.variantId, variant]));
    this.discountCodes = new Map(
      discountCodes.map((discount) => [discount.code, discount]),
    );
  }

  addItem(_variantId: string, _quantity = 1): CartLine {
    throw new Error("Not implemented: ShoppingCart.addItem");
  }

  updateQuantity(_variantId: string, _quantity: number): CartLine {
    throw new Error("Not implemented: ShoppingCart.updateQuantity");
  }

  removeItem(_variantId: string): void {
    throw new Error("Not implemented: ShoppingCart.removeItem");
  }

  getItems(): CartLine[] {
    throw new Error("Not implemented: ShoppingCart.getItems");
  }

  getTotalCents(): number {
    throw new Error("Not implemented: ShoppingCart.getTotalCents");
  }

  applyDiscount(_code: string | null): void {
    throw new Error("Not implemented: ShoppingCart.applyDiscount");
  }

  getSnapshot(): CartSnapshot {
    throw new Error("Not implemented: ShoppingCart.getSnapshot");
  }
}

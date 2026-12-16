# Apparel Shopping Cart

**Medium · 60 minutes · Build · State Management, Data Modeling, Data Isolation, Money, Cart**

An apparel storefront sells the same product in several size and color variants. The
cart is the only place where the shopper's choices live, so it has to merge repeat
adds without shuffling the list, respect per-variant stock, and keep every amount in
exact integer cents. The checkout page also reads the cart through a snapshot; a
careless UI must never be able to mutate the real cart through that copy.

## What you are building

Implement a `ShoppingCart` in `src/index.ts` for a catalog supplied to the
constructor. The catalog is fixed for the lifetime of the cart. A cart line is keyed
by `variantId` and remembers the order in which variants were first added.

The cart supports optional discount codes configured alongside the catalog. Discounts
are applied to the whole subtotal, never per line, and the cart total is always an
integer number of cents.

## Public API

```ts
export interface CatalogVariant {
  variantId: string;
  productId: string;
  productName: string;
  size: string;
  color: string;
  priceCents: number;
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
  constructor(catalog: CatalogVariant[], discountCodes?: DiscountCode[]);
  addItem(variantId: string, quantity?: number): CartLine;
  updateQuantity(variantId: string, quantity: number): CartLine;
  removeItem(variantId: string): void;
  getItems(): CartLine[];
  getTotalCents(): number;
  applyDiscount(code: string | null): void;
  getSnapshot(): CartSnapshot;
}
```

## Requirements

### Catalog and discount configuration

- `catalog` must be an array. Every entry must be an object with non-empty string
  `variantId`, `productId`, `productName`, `size`, and `color` fields.
- `variantId` values must be unique.
- `priceCents` must be a positive safe integer. `stock` must be a non-negative safe
  integer.
- `discountCodes` defaults to an empty array. Each `code` must be a non-empty,
  unique string. `kind` must be `"percent"` or `"fixed"`.
- A `"percent"` value must be an integer from 1 through 100. A `"fixed"` value must
  be a positive safe integer number of cents.
- Malformed shapes and string fields throw `TypeError`. Duplicate identifiers and
  out-of-range numbers throw `RangeError`.

### Adding items

- `addItem` defaults `quantity` to `1`. The quantity must be a positive safe integer,
  otherwise throw `RangeError`.
- `variantId` must be a non-empty string, otherwise throw `TypeError`. An id that is
  not in the catalog throws `RangeError`.
- Adding a variant already in the cart merges the quantities into the existing line
  and keeps that line's original position.
- The resulting quantity may not exceed the variant's `stock`. A rejected add throws
  `RangeError` and leaves the cart completely unchanged.
- A line total is `unitPriceCents * quantity` and must be a safe integer. An add that
  would overflow throws `RangeError` and leaves the cart unchanged.
- `addItem` returns a detached copy of the affected line.

### Updating and removing

- `updateQuantity` sets an absolute quantity. The quantity must be a positive safe
  integer and the variant must already be in the cart; otherwise throw `RangeError`.
- The new quantity may not exceed stock, and the resulting line total must be a safe
  integer. A rejected update throws `RangeError` and changes nothing.
- `updateQuantity` returns a detached copy of the updated line.
- `removeItem` removes the line if present and is a no-op for a variant that is not in
  the cart. A non-string or empty id throws `TypeError`.
- Removing and later re-adding a variant appends it to the end of the cart.

### Reading the cart

- `getItems` returns lines ordered by first insertion, as detached copies. Mutating
  the returned array or any returned line must not affect the cart.
- The subtotal is the sum of all `lineTotalCents` values.
- A `"percent"` discount is `Math.floor(subtotalCents * value / 100)`.
- A `"fixed"` discount is `Math.min(value, subtotalCents)`.
- `totalCents = subtotalCents - discountCents`. All totals are integer cents.
- `getTotalCents` returns `totalCents` after the active discount.
- `applyDiscount(null)` clears the active code. A non-string or empty code throws
  `TypeError`. An unknown code throws `RangeError` and keeps the previous discount.
- `getSnapshot` returns `{ items, subtotalCents, discountCents, totalCents,
  discountCode }` where `items` is ordered like `getItems`. Every part of the
  snapshot is detached from the cart.
- An empty cart has an empty `items` array, zero totals, and `discountCode: null`.

## Examples

```ts
const cart = new ShoppingCart(catalog, [
  { code: "SAVE10", kind: "percent", value: 10 },
]);

cart.addItem("tee-black-s", 2); // { quantity: 2, lineTotalCents: 5000, ... }
cart.addItem("hoodie-sand-m"); // 6400 cents
cart.addItem("tee-black-s", 1); // merges to quantity 3, still first in the list

cart.getItems().map((line) => line.variantId);
// ["tee-black-s", "hoodie-sand-m"]

cart.applyDiscount("SAVE10");
cart.getSnapshot();
// subtotalCents: 13900, discountCents: 1390, totalCents: 12510
```

```ts
cart.applyDiscount(null); // discountCode: null, discountCents: 0
cart.getTotalCents(); // 13900
```

## Constraints

- Pure in-memory TypeScript. No React, no database, no filesystem.
- No new dependencies.
- All money values are integer cents; never use floating-point arithmetic for totals.
- The catalog is read-only input and must not be mutated.

## Running the tests

```bash
mc test apparel-shopping-cart
```

Reference solution: `mc test apparel-shopping-cart --solution`.

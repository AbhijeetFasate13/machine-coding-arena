# Shipping Cost

**Medium · 60 minutes · Build · Parsing, Transactions, Integer Overflow, Pricing**

A parcel carrier prices shipments by region with tiered per-gram brackets plus a
fixed handling fee. Tariffs change often, so registration must be atomic: a
malformed update must never leave a half-valid price list behind.

## What you are building

Implement `ShippingCostService` in `src/index.ts`. Pricing is **cumulative**
across brackets: grams in the first bracket are charged at the first rate,
grams beyond it at the next rate, and so on — like income tax brackets.

## Public API

```ts
export interface TariffTier {
  upToGrams: number; // inclusive bracket ceiling; last tier is Infinity
  perGramCents: number;
}
export interface Tariff {
  region: string;
  tiers: TariffTier[];
  fixedFeeCents: number;
}
export class ShippingCostService {
  registerTariff(tariff: Tariff): void;
  quote(region: string, weightGrams: number): number;
  listTariffs(): Tariff[];
}
```

## Requirements

- `registerTariff` registers or replaces the tariff for `tariff.region`.
  Validation is complete before any state changes (atomic): region is a
  non-empty string; tiers are a non-empty array whose `upToGrams` values are
  positive safe integers in strictly increasing order, with the last tier's
  `upToGrams` exactly `Infinity`; every `perGramCents` and the
  `fixedFeeCents` are non-negative safe integers. Violations throw
  `TypeError`/`RangeError` and leave the previous tariff intact.
- `quote(region, weightGrams)` returns `fixedFeeCents + sum over brackets of
  grams-in-bracket * perGramCents`. Exactly at a bracket boundary only the
  lower bracket applies to those grams. Weight must be a positive safe
  integer; unknown regions throw `Error` mentioning the region.
- If an intermediate or final total exceeds `Number.MAX_SAFE_INTEGER`, throw
  `RangeError` instead of returning an imprecise number.
- `listTariffs()` returns tariffs sorted by region as deep copies: mutating a
  returned tariff (or the object handed to `registerTariff`) never affects the
  service.

## Examples

```ts
const service = new ShippingCostService();
service.registerTariff({
  region: "EU",
  fixedFeeCents: 300,
  tiers: [
    { upToGrams: 1000, perGramCents: 2 },
    { upToGrams: 5000, perGramCents: 1 },
    { upToGrams: Infinity, perGramCents: 0 },
  ],
});
service.quote("EU", 1500); // 300 + 1000*2 + 500*1 = 2800
```

## Constraints

- Pure in-memory; integer cents/grams only; no dependencies.

## Running the tests

```bash
mc test shipping-cost
```

Reference solution: `mc test shipping-cost --solution`.

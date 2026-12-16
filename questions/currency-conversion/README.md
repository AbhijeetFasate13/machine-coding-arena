# Currency Conversion

**Easy · 60 minutes · Build · Graph Algorithms, Floating-Point Arithmetic, Parsing, Currency**

A treasury dashboard quotes cross-currency amounts from a table of rates that
traders update in batches. A half-applied batch can misprice every downstream
trade, so registration is all-or-nothing. Conversion is deliberately
conservative: a direct rate wins, a single intermediate currency is acceptable,
but a three-leg synthetic rate must never be used silently. Route discovery is
allowed to look further ahead.

## What you are building

Implement an in-memory `CurrencyConverter` in `src/index.ts`. It stores directed
rates (`from` → `to`), converts amounts, removes rates, and searches a directed
graph of currencies for the best multi-hop route.

Rates are directed. Registering `USD → EUR` says nothing about `EUR → USD`.

## Public API

```ts
export interface RateEntry {
  from: string;
  to: string;
  rate: number;
}

export interface RateRecord {
  from: string;
  to: string;
  rate: number;
}

export class NoRouteError extends Error {
  constructor(from: string, to: string);
  // message: `No conversion path from ${from} to ${to}`
}

export class CurrencyConverter {
  setRate(from: string, to: string, rate: number): void;
  setRates(entries: readonly RateEntry[]): void;
  removeRate(from: string, to: string): boolean;
  getRate(from: string, to: string): number | undefined;
  convert(amount: number, from: string, to: string): number;
  findBestRoute(from: string, to: string): string[] | undefined;
  getRates(): RateRecord[];
}
```

## Requirements

### Validation

- A currency code must be a string matching `/^[A-Z]{3}$/` (three uppercase
  ASCII letters). Anything else throws `TypeError` with
  `Invalid currency code: <value>`.
- A rate must be a finite number greater than zero; otherwise throw `RangeError`.
- Registering a rate where `from === to` throws `RangeError`; identity is
  implicit and cannot be overwritten.
- An amount must be a finite number greater than or equal to zero; otherwise
  throw `RangeError`.
- Validation runs in this order: `from` code, `to` code, identical-pair check,
  rate. Amount validation runs before the codes in `convert`.

### Registration

- `setRate` registers or replaces one directed rate.
- `setRates` validates **every** entry before committing any of them. If one
  entry is invalid, the error from the first invalid entry is thrown and no rate
  from the batch is applied — not even entries that appeared before the failure.
- Within one batch, a repeated `from`/`to` pair is allowed; the last occurrence
  wins.
- `removeRate` returns `true` when a rate existed and was removed, `false`
  otherwise. Removing `X → X` is always `false`.

### Reading rates

- `getRate` returns the direct rate for the pair, `1` when `from === to`, and
  `undefined` when no direct rate exists. It never follows intermediate hops.
- `getRates` returns a fresh array of fresh objects, sorted by `from` then `to`
  (plain ascending string comparison). Mutating the result must not affect the
  converter.

### `convert(amount, from, to)`

- `from === to` returns `amount` unchanged.
- A direct rate is used first, even when a synthetic path would be cheaper.
- With no direct rate, exactly **one** intermediate currency is allowed:
  `from → pivot → to`. Among the valid pivots, the highest effective rate
  (`rate(from, pivot) * rate(pivot, to)`) wins.
- Paths with two or more intermediate currencies are never used. When neither a
  direct nor a one-intermediate rate exists, throw `NoRouteError`.
- Results are raw floating-point products; callers compare with a tolerance.

### `findBestRoute(from, to)`

- Returns the full path including both endpoints, for example
  `["USD", "EUR", "GBP"]`.
- `from === to` returns `[from]`. No path returns `undefined`.
- The best route has the fewest hops. Among routes with the same number of hops,
  the lexicographically smallest sequence of codes wins (compare element by
  element with plain string ordering).
- Cycles are allowed in the graph and must not cause infinite search. Registered
  self-rates are impossible, but longer cycles are legal.
- `findBestRoute` searches the whole graph and is independent of `convert`'s
  single-intermediate limit.

## Examples

```ts
const converter = new CurrencyConverter();

converter.setRates([
  { from: "USD", to: "EUR", rate: 0.9 },
  { from: "EUR", to: "GBP", rate: 0.8 },
  { from: "GBP", to: "JPY", rate: 190 },
  { from: "USD", to: "JPY", rate: 150 },
]);

converter.convert(100, "USD", "EUR"); // 90
converter.convert(100, "USD", "GBP"); // 72 (via EUR)
converter.convert(100, "USD", "JPY"); // 15000 (direct rate, not via EUR/GBP)

converter.findBestRoute("USD", "JPY"); // ["USD", "JPY"]
converter.findBestRoute("EUR", "JPY"); // ["EUR", "GBP", "JPY"]
```

```ts
converter.setRate("EUR", "USD", 1.1); // overwrite a single rate
converter.getRate("USD", "USD"); // 1
converter.getRate("JPY", "USD"); // undefined
converter.removeRate("EUR", "USD"); // true
```

## Constraints

- Pure in-memory, no dependencies, no network.
- Rates are directed; there is no implicit reverse rate.
- Keep the public API exactly as specified — the tests import it directly.

## Running the tests

```bash
mc test currency-conversion
```

Reference solution: `mc test currency-conversion --solution`.

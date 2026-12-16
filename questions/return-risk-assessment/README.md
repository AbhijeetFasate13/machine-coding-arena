# Return Risk Assessment

**Easy · 45 minutes · Debug · AI Coding, Debugging, Input Validation, Scoring, Batch Processing**

A returns desk scores each return request for fraud/abuse risk. Support reports
wrong bands at the thresholds, premium customers scoring *worse* than standard
ones, and one malformed request aborting an entire batch.

## What you are building

Repair `assessReturnRisk` and `assessBatch` in `src/index.ts`.

### Symptoms

- Boundary values (exactly 5 returns, exactly 90 days, exactly 50000 cents)
  are scored by the wrong rule.
- Premium tier increases the score and adds a spurious reason.
- Final-sale items are not scored at all, and scores can exceed 100.
- `assessBatch` throws on the first invalid item instead of isolating it.

## Public API

```ts
export type CustomerTier = "standard" | "premium";
export interface RiskInput {
  orderValueCents: number;
  returnCount90: number;
  daysSinceDelivery: number;
  isFinalSale: boolean;
  tier: CustomerTier;
}
export interface RiskAssessment {
  score: number;
  band: "low" | "medium" | "high";
  reasons: string[];
}
export type RiskOutcome =
  | { index: number; ok: true; assessment: RiskAssessment }
  | { index: number; ok: false; error: string };
export function assessReturnRisk(input: RiskInput): RiskAssessment;
export function assessBatch(inputs: RiskInput[]): RiskOutcome[];
```

## Requirements

- Scoring (all thresholds inclusive as written):
  - `isFinalSale`: +40, reason `"final_sale"`.
  - `returnCount90 >= 5`: +30 `"frequent_returns"`; `>= 3`: +15 `"repeat_returns"`.
  - `daysSinceDelivery > 90`: +20 `"late_return"`; `> 30`: +10 `"aging_return"`.
  - `orderValueCents >= 50000`: +10 `"high_value"`.
  - `tier === "premium"`: −10 (no reason added).
  - Clamp the final score to 0–100. Band: `>= 60` high, `>= 30` medium, else low.
- Validation: the three numeric fields must be non-negative integers
  (`RangeError` otherwise, including NaN/Infinity/fractions);
  `isFinalSale` must be a boolean (`TypeError`); `tier` must be
  `"standard" | "premium"` (`RangeError`). Unknown extra fields and non-object
  inputs throw `TypeError`.
- `assessBatch` never throws for a bad item: it returns one outcome per input
  in order, with `{ index, ok: false, error }` for invalid items. A non-array
  argument throws `TypeError`.
- The function is pure and deterministic; reasons appear in the order listed
  above.

## Examples

```ts
assessReturnRisk({
  orderValueCents: 60_000,
  returnCount90: 3,
  daysSinceDelivery: 10,
  isFinalSale: false,
  tier: "premium",
});
// { score: 15, band: "low", reasons: ["repeat_returns", "high_value"] }
```

## Constraints

- Pure functions, no dependencies, no clocks.

## Running the tests

```bash
mc test return-risk-assessment
```

Reference solution: `mc test return-risk-assessment --solution`.

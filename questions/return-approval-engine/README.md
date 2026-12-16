# Return Approval Engine

**Hard · 75 minutes · Debug · Debugging, Parsing, Input Validation, Rule Engine, Error Isolation**

Return requests arrive as one JSON object per line from a legacy pipeline.
The parser was hand-rolled and has drifted from the JSON grammar; the policy
engine applies its rejection rules in the wrong order and crashes whole batches
on a single bad line.

## What you are building

Repair `parseJsonSubset`, `evaluateReturn`, and `evaluateLines` in
`src/index.ts`.

### Symptoms

- The parser accepts trailing commas, duplicate keys, `01`, `.5`, and invalid
  escapes like `\x`.
- The risk rule fires before the final-sale and too-late rules, so decisions
  cite the wrong reason; a score of exactly 60 is approved.
- One malformed line aborts the whole batch.

## Public API

```ts
export class ParseError extends Error {}
export function parseJsonSubset(text: string): unknown;
export interface ReturnRequest {
  orderId: string;
  amountCents: number;
  daysSinceDelivery: number;
  finalSale: boolean;
  returnCount90: number;
}
export type ReturnDecision =
  | { status: "approved"; score: number }
  | { status: "rejected"; reason: string; score: number }
  | { status: "error"; error: string };
export function evaluateReturn(input: unknown): ReturnDecision;
export function evaluateLines(lines: string[]): ReturnDecision[];
```

## Requirements

### Parser (strict JSON subset)

- Values: objects, arrays, strings, numbers, `true`, `false`, `null`.
  Whitespace is space/tab/CR/LF only.
- Numbers follow `-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?`. Reject leading
  zeros, leading `+`/`.`, trailing `.`, bare exponents, `NaN`, `Infinity`.
- Object keys are double-quoted strings; duplicate keys are rejected.
  Trailing commas are rejected everywhere.
- Strings support `\" \\ \/ \b \f \n \r \t \uXXXX` (exactly 4 hex digits);
  any other escape, an unterminated string, or an unescaped control
  character (< 0x20) is rejected.
- Trailing non-whitespace after the top-level value is rejected; so is empty
  input. All parse failures throw `ParseError`; non-string input throws
  `TypeError`.

### Policy engine

- Validation (failures yield `{ status: "error" }`, never a throw from
  `evaluateReturn`): exactly the five fields above; `orderId` a non-empty
  string; `amountCents` a positive safe integer; `daysSinceDelivery` and
  `returnCount90` non-negative safe integers; `finalSale` a boolean.
- Score: `min(45, returnCount90 * 15) + (daysSinceDelivery > 30 ? 20 : 0) +
  (amountCents >= 100_000 ? 10 : 0)`.
- Rejection rules in order, first match wins:
  1. `finalSale` → reason `"final_sale"`.
  2. `daysSinceDelivery > 90` → reason `"too_late"`.
  3. `score >= 60` → reason `"risk_score"`.
  Otherwise approved. The computed score is reported in every non-error
  decision.
- `evaluateLines` isolates per-line failures: a parse or validation error on
  one line produces an `error` decision for that line and never affects the
  others. Results preserve input order.

## Examples

```ts
parseJsonSubset('{"a": [1, 2.5e1, null]}'); // { a: [1, 25, null] }
parseJsonSubset('{"a": 1,}'); // throws ParseError

evaluateLines([
  '{"orderId":"o1","amountCents":5000,"daysSinceDelivery":95,"finalSale":false,"returnCount90":0}',
  'not json',
]);
// [{ status: "rejected", reason: "too_late", score: 20 }, { status: "error", ... }]
```

## Constraints

- No `JSON.parse` shortcut for the subset parser (it would accept/reject the
  wrong things); no dependencies.

## Running the tests

```bash
mc test return-approval-engine
```

Reference solution: `mc test return-approval-engine --solution`.

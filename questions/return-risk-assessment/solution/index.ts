export type CustomerTier = "standard" | "premium";
export type RiskBand = "low" | "medium" | "high";

export interface RiskInput {
  orderValueCents: number;
  returnCount90: number;
  daysSinceDelivery: number;
  isFinalSale: boolean;
  tier: CustomerTier;
}

export interface RiskAssessment {
  score: number;
  band: RiskBand;
  reasons: string[];
}

export type RiskOutcome =
  | { index: number; ok: true; assessment: RiskAssessment }
  | { index: number; ok: false; error: string };

const KNOWN_FIELDS = new Set([
  "orderValueCents",
  "returnCount90",
  "daysSinceDelivery",
  "isFinalSale",
  "tier",
]);

function validate(input: unknown): RiskInput {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("input must be an object");
  }
  const record = input as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!KNOWN_FIELDS.has(key)) throw new TypeError(`unknown field: ${key}`);
  }
  const nonNegativeInt = (value: unknown, name: string): number => {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
      throw new RangeError(`${name} must be a non-negative integer`);
    }
    return value;
  };
  const orderValueCents = nonNegativeInt(record.orderValueCents, "orderValueCents");
  const returnCount90 = nonNegativeInt(record.returnCount90, "returnCount90");
  const daysSinceDelivery = nonNegativeInt(record.daysSinceDelivery, "daysSinceDelivery");
  if (typeof record.isFinalSale !== "boolean") {
    throw new TypeError("isFinalSale must be a boolean");
  }
  if (record.tier !== "standard" && record.tier !== "premium") {
    throw new RangeError('tier must be "standard" or "premium"');
  }
  return {
    orderValueCents,
    returnCount90,
    daysSinceDelivery,
    isFinalSale: record.isFinalSale,
    tier: record.tier,
  };
}

export function assessReturnRisk(input: RiskInput): RiskAssessment {
  const { orderValueCents, returnCount90, daysSinceDelivery, isFinalSale, tier } = validate(input);
  let score = 0;
  const reasons: string[] = [];

  if (isFinalSale) {
    score += 40;
    reasons.push("final_sale");
  }
  if (returnCount90 >= 5) {
    score += 30;
    reasons.push("frequent_returns");
  } else if (returnCount90 >= 3) {
    score += 15;
    reasons.push("repeat_returns");
  }
  if (daysSinceDelivery > 90) {
    score += 20;
    reasons.push("late_return");
  } else if (daysSinceDelivery > 30) {
    score += 10;
    reasons.push("aging_return");
  }
  if (orderValueCents >= 50_000) {
    score += 10;
    reasons.push("high_value");
  }
  if (tier === "premium") {
    score -= 10;
  }

  score = Math.min(100, Math.max(0, score));
  const band: RiskBand = score >= 60 ? "high" : score >= 30 ? "medium" : "low";
  return { score, band, reasons };
}

export function assessBatch(inputs: RiskInput[]): RiskOutcome[] {
  if (!Array.isArray(inputs)) throw new TypeError("inputs must be an array");
  return inputs.map((input, index): RiskOutcome => {
    try {
      return { index, ok: true, assessment: assessReturnRisk(input) };
    } catch (error) {
      return { index, ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  });
}

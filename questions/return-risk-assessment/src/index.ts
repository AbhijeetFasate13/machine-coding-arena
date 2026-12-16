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

function validate(input: RiskInput): RiskInput {
  if (!input || typeof input !== "object") throw new TypeError("input must be an object");
  return input;
}

export function assessReturnRisk(input: RiskInput): RiskAssessment {
  const { orderValueCents, returnCount90, daysSinceDelivery, isFinalSale, tier } = validate(input);
  let score = 0;
  const reasons: string[] = [];

  if (returnCount90 > 5) {
    score += 30;
    reasons.push("frequent_returns");
  } else if (returnCount90 > 3) {
    score += 15;
    reasons.push("repeat_returns");
  }
  if (daysSinceDelivery >= 90) {
    score += 20;
    reasons.push("late_return");
  } else if (daysSinceDelivery >= 30) {
    score += 10;
    reasons.push("aging_return");
  }
  if (orderValueCents > 50_000) {
    score += 10;
    reasons.push("high_value");
  }
  if (tier === "premium") {
    score += 10;
    reasons.push("premium_customer");
  }
  void isFinalSale;

  const band: RiskBand = score > 60 ? "high" : score > 30 ? "medium" : "low";
  return { score, band, reasons };
}

export function assessBatch(inputs: RiskInput[]): RiskOutcome[] {
  if (!Array.isArray(inputs)) throw new TypeError("inputs must be an array");
  return inputs.map((input, index): RiskOutcome => ({
    index,
    ok: true,
    assessment: assessReturnRisk(input),
  }));
}

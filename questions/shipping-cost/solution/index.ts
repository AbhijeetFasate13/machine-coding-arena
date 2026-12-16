export interface TariffTier {
  /** Upper bound (inclusive) of this bracket, in grams. Last tier must be Infinity. */
  upToGrams: number;
  /** Cents charged per gram inside this bracket. */
  perGramCents: number;
}

export interface Tariff {
  region: string;
  tiers: TariffTier[];
  fixedFeeCents: number;
}

function assertRegion(region: unknown): asserts region is string {
  if (typeof region !== "string" || region.trim().length === 0) {
    throw new TypeError("region must be a non-empty string");
  }
}

function validateTariff(tariff: Tariff): Tariff {
  if (!tariff || typeof tariff !== "object") throw new TypeError("tariff must be an object");
  assertRegion(tariff.region);
  if (!Array.isArray(tariff.tiers) || tariff.tiers.length === 0) {
    throw new RangeError("tiers must be a non-empty array");
  }
  if (!Number.isSafeInteger(tariff.fixedFeeCents) || tariff.fixedFeeCents < 0) {
    throw new RangeError("fixedFeeCents must be a non-negative safe integer");
  }
  let previous = 0;
  const tiers = tariff.tiers.map((tier, index) => {
    if (!tier || typeof tier !== "object") throw new TypeError("tier must be an object");
    const isLast = index === tariff.tiers.length - 1;
    const { upToGrams, perGramCents } = tier;
    if (isLast) {
      if (upToGrams !== Number.POSITIVE_INFINITY) {
        throw new RangeError("last tier upToGrams must be Infinity");
      }
    } else if (!Number.isSafeInteger(upToGrams) || upToGrams <= previous) {
      throw new RangeError("tier upToGrams values must be positive safe integers in increasing order");
    }
    if (!Number.isSafeInteger(perGramCents) || perGramCents < 0) {
      throw new RangeError("perGramCents must be a non-negative safe integer");
    }
    if (!isLast) previous = upToGrams as number;
    return { upToGrams, perGramCents };
  });
  return { region: tariff.region, tiers, fixedFeeCents: tariff.fixedFeeCents };
}

export class ShippingCostService {
  private readonly tariffs = new Map<string, Tariff>();

  registerTariff(tariff: Tariff): void {
    // Validate completely before touching stored state (atomic registration).
    const validated = validateTariff(tariff);
    this.tariffs.set(validated.region, validated);
  }

  quote(region: string, weightGrams: number): number {
    assertRegion(region);
    if (!Number.isSafeInteger(weightGrams) || weightGrams <= 0) {
      throw new RangeError("weightGrams must be a positive safe integer");
    }
    const tariff = this.tariffs.get(region);
    if (!tariff) throw new Error(`unknown region: ${region}`);

    let total = tariff.fixedFeeCents;
    let bracketStart = 0;
    for (const tier of tariff.tiers) {
      const bracketEnd = Math.min(weightGrams, tier.upToGrams);
      const gramsInBracket = Math.max(0, bracketEnd - bracketStart);
      total += gramsInBracket * tier.perGramCents;
      if (!Number.isSafeInteger(total)) {
        throw new RangeError("quote overflow");
      }
      if (weightGrams <= tier.upToGrams) break;
      bracketStart = tier.upToGrams;
    }
    return total;
  }

  listTariffs(): Tariff[] {
    return [...this.tariffs.values()]
      .sort((a, b) => (a.region < b.region ? -1 : a.region > b.region ? 1 : 0))
      .map((tariff) => ({
        region: tariff.region,
        fixedFeeCents: tariff.fixedFeeCents,
        tiers: tariff.tiers.map((tier) => ({ ...tier })),
      }));
  }
}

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

export class ShippingCostService {
  registerTariff(_tariff: Tariff): void {
    throw new Error("Not implemented: registerTariff");
  }

  quote(_region: string, _weightGrams: number): number {
    throw new Error("Not implemented: quote");
  }

  listTariffs(): Tariff[] {
    throw new Error("Not implemented: listTariffs");
  }
}

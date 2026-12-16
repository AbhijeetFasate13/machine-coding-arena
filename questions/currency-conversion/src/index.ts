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
  constructor(from: string, to: string) {
    super(`No conversion path from ${from} to ${to}`);
    this.name = "NoRouteError";
  }
}

export class CurrencyConverter {
  /** Register or replace a single directed rate. */
  setRate(_from: string, _to: string, _rate: number): void {
    throw new Error("Not implemented: CurrencyConverter.setRate");
  }

  /** Register a batch of directed rates atomically. */
  setRates(_entries: readonly RateEntry[]): void {
    throw new Error("Not implemented: CurrencyConverter.setRates");
  }

  /** Remove a directed rate. Returns true when a rate existed. */
  removeRate(_from: string, _to: string): boolean {
    throw new Error("Not implemented: CurrencyConverter.removeRate");
  }

  /** Direct rate between two currencies, or 1 for identical codes. */
  getRate(_from: string, _to: string): number | undefined {
    throw new Error("Not implemented: CurrencyConverter.getRate");
  }

  /** Convert using a direct rate, or exactly one intermediate currency. */
  convert(_amount: number, _from: string, _to: string): number {
    throw new Error("Not implemented: CurrencyConverter.convert");
  }

  /** Shortest route with a lexicographic tie-break. */
  findBestRoute(_from: string, _to: string): string[] | undefined {
    throw new Error("Not implemented: CurrencyConverter.findBestRoute");
  }

  /** All direct rates, sorted by source then target. */
  getRates(): RateRecord[] {
    throw new Error("Not implemented: CurrencyConverter.getRates");
  }
}

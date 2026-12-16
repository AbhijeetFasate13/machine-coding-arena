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

const CODE_PATTERN = /^[A-Z]{3}$/;

function assertCode(code: string): void {
  if (typeof code !== "string" || !CODE_PATTERN.test(code)) {
    throw new TypeError(`Invalid currency code: ${String(code)}`);
  }
}

function assertRate(rate: number): void {
  if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) {
    throw new RangeError("rate must be a positive finite number");
  }
}

function assertAmount(amount: number): void {
  if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0) {
    throw new RangeError("amount must be a non-negative finite number");
  }
}

function pairKey(from: string, to: string): string {
  return `${from}:${to}`;
}

function compareCodes(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

interface NormalizedEntry {
  from: string;
  to: string;
  rate: number;
}

function normalizeEntry(entry: RateEntry): NormalizedEntry {
  if (!entry || typeof entry !== "object") {
    throw new TypeError("rate entry must be an object");
  }
  assertCode(entry.from);
  assertCode(entry.to);
  if (entry.from === entry.to) {
    throw new RangeError("cannot register a rate between identical currencies");
  }
  assertRate(entry.rate);
  return { from: entry.from, to: entry.to, rate: entry.rate };
}

export class CurrencyConverter {
  private readonly rates = new Map<string, number>();
  private readonly outgoing = new Map<string, Set<string>>();

  setRate(from: string, to: string, rate: number): void {
    this.commit([normalizeEntry({ from, to, rate })]);
  }

  setRates(entries: readonly RateEntry[]): void {
    if (!Array.isArray(entries)) {
      throw new TypeError("entries must be an array of rate entries");
    }
    const normalized = entries.map((entry) => normalizeEntry(entry));
    this.commit(normalized);
  }

  removeRate(from: string, to: string): boolean {
    assertCode(from);
    assertCode(to);
    if (from === to) return false;
    const key = pairKey(from, to);
    if (!this.rates.delete(key)) return false;
    const neighbours = this.outgoing.get(from);
    if (neighbours) {
      neighbours.delete(to);
      if (neighbours.size === 0) this.outgoing.delete(from);
    }
    return true;
  }

  getRate(from: string, to: string): number | undefined {
    assertCode(from);
    assertCode(to);
    if (from === to) return 1;
    return this.rates.get(pairKey(from, to));
  }

  convert(amount: number, from: string, to: string): number {
    assertAmount(amount);
    assertCode(from);
    assertCode(to);
    if (from === to) return amount;

    const direct = this.rates.get(pairKey(from, to));
    if (direct !== undefined) {
      return amount * direct;
    }

    let bestRate: number | undefined;
    for (const pivot of this.sortedNeighbours(from)) {
      const first = this.rates.get(pairKey(from, pivot));
      const second = this.rates.get(pairKey(pivot, to));
      if (first === undefined || second === undefined) continue;
      const effective = first * second;
      if (bestRate === undefined || effective > bestRate) {
        bestRate = effective;
      }
    }

    if (bestRate === undefined) {
      throw new NoRouteError(from, to);
    }
    return amount * bestRate;
  }

  findBestRoute(from: string, to: string): string[] | undefined {
    assertCode(from);
    assertCode(to);
    if (from === to) return [from];

    const visited = new Set<string>([from]);
    let frontier: string[][] = [[from]];

    while (frontier.length > 0) {
      const next: string[][] = [];
      for (const path of frontier) {
        const current = path[path.length - 1];
        for (const neighbour of this.sortedNeighbours(current)) {
          if (visited.has(neighbour)) continue;
          const candidate = [...path, neighbour];
          if (neighbour === to) return candidate;
          visited.add(neighbour);
          next.push(candidate);
        }
      }
      frontier = next;
    }

    return undefined;
  }

  getRates(): RateRecord[] {
    const records: RateRecord[] = [];
    for (const [key, rate] of this.rates) {
      const separator = key.indexOf(":");
      records.push({
        from: key.slice(0, separator),
        to: key.slice(separator + 1),
        rate,
      });
    }
    records.sort(
      (left, right) =>
        compareCodes(left.from, right.from) || compareCodes(left.to, right.to),
    );
    return records;
  }

  private commit(entries: readonly NormalizedEntry[]): void {
    for (const entry of entries) {
      this.rates.set(pairKey(entry.from, entry.to), entry.rate);
      let neighbours = this.outgoing.get(entry.from);
      if (!neighbours) {
        neighbours = new Set<string>();
        this.outgoing.set(entry.from, neighbours);
      }
      neighbours.add(entry.to);
    }
  }

  private sortedNeighbours(code: string): string[] {
    const neighbours = this.outgoing.get(code);
    if (!neighbours) return [];
    return [...neighbours].sort(compareCodes);
  }
}

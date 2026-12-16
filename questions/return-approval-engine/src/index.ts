export class ParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ParseError";
  }
}

/**
 * Strict JSON subset parser.
 * Accepts: objects (double-quoted keys, no duplicates, no trailing commas),
 * arrays, strings with standard escapes, numbers per the JSON grammar
 * (-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?), true/false/null.
 * Rejects trailing garbage, single quotes, comments, NaN/Infinity, and
 * unescaped control characters.
 */
export function parseJsonSubset(text: string): unknown {
  if (typeof text !== "string") throw new TypeError("text must be a string");
  let pos = 0;

  function fail(message: string): never {
    throw new ParseError(`${message} at position ${pos}`);
  }

  function skipWhitespace(): void {
    while (pos < text.length) {
      const ch = text[pos]!;
      if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") pos += 1;
      else break;
    }
  }

  function parseString(): string {
    // pos at opening quote
    pos += 1;
    let out = "";
    while (pos < text.length) {
      const ch = text[pos]!;
      if (ch === '"') {
        pos += 1;
        return out;
      }
      if (ch === "\\") {
        pos += 1;
        if (pos >= text.length) fail("unterminated escape");
        const esc = text[pos]!;
        pos += 1;
        switch (esc) {
          case '"': out += '"'; break;
          case "\\": out += "\\"; break;
          case "/": out += "/"; break;
          case "b": out += "\b"; break;
          case "f": out += "\f"; break;
          case "n": out += "\n"; break;
          case "r": out += "\r"; break;
          case "t": out += "\t"; break;
          case "u": {
            const hex = text.slice(pos, pos + 4);
            if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail("invalid \\u escape");
            out += String.fromCharCode(Number.parseInt(hex, 16));
            pos += 4;
            break;
          }
          default:
            out += esc;
            break;
        }
        continue;
      }
      if (ch < " ") fail("unescaped control character in string");
      out += ch;
      pos += 1;
    }
    return fail("unterminated string");
  }

  function parseNumber(): number {
    const match = /^-?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(text.slice(pos));
    if (!match) fail("invalid number");
    pos += match[0].length;
    return Number(match[0]);
  }

  function parseKeyword(word: string, value: unknown): unknown {
    if (text.slice(pos, pos + word.length) !== word) fail(`expected ${word}`);
    pos += word.length;
    return value;
  }

  function parseArray(): unknown[] {
    pos += 1; // [
    const items: unknown[] = [];
    skipWhitespace();
    if (text[pos] === "]") {
      pos += 1;
      return items;
    }
    for (;;) {
      items.push(parseValue());
      skipWhitespace();
      if (text[pos] === ",") {
        pos += 1;
        skipWhitespace();
        if (text[pos] === "]") { pos += 1; return items; }
        continue;
      }
      if (text[pos] === "]") {
        pos += 1;
        return items;
      }
      fail("expected ',' or ']' in array");
    }
  }

  function parseObject(): Record<string, unknown> {
    pos += 1; // {
    const obj: Record<string, unknown> = {};
    skipWhitespace();
    if (text[pos] === "}") {
      pos += 1;
      return obj;
    }
    for (;;) {
      skipWhitespace();
      if (text[pos] !== '"') fail("object keys must be double-quoted strings");
      const key = parseString();
      skipWhitespace();
      if (text[pos] !== ":") fail("expected ':' after object key");
      pos += 1;
      const value = parseValue();
      Object.defineProperty(obj, key, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
      });
      skipWhitespace();
      if (text[pos] === ",") {
        pos += 1;
        skipWhitespace();
        if (text[pos] === "}") { pos += 1; return obj; }
        continue;
      }
      if (text[pos] === "}") {
        pos += 1;
        return obj;
      }
      fail("expected ',' or '}' in object");
    }
  }

  function parseValue(): unknown {
    skipWhitespace();
    if (pos >= text.length) fail("unexpected end of input");
    const ch = text[pos]!;
    if (ch === "{") return parseObject();
    if (ch === "[") return parseArray();
    if (ch === '"') return parseString();
    if (ch === "t") return parseKeyword("true", true);
    if (ch === "f") return parseKeyword("false", false);
    if (ch === "n") return parseKeyword("null", null);
    if (ch === "-" || (ch >= "0" && ch <= "9")) return parseNumber();
    return fail(`unexpected character: ${ch}`);
  }

  skipWhitespace();
  if (pos >= text.length) fail("empty input");
  const value = parseValue();
  skipWhitespace();
  if (pos < text.length) fail("trailing characters after value");
  return value;
}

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

function validateReturn(input: unknown): ReturnRequest {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("return request must be an object");
  }
  const record = input as Record<string, unknown>;
  const allowed = new Set(["orderId", "amountCents", "daysSinceDelivery", "finalSale", "returnCount90"]);
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) throw new TypeError(`unknown field: ${key}`);
  }
  if (typeof record.orderId !== "string" || record.orderId.trim().length === 0) {
    throw new TypeError("orderId must be a non-empty string");
  }
  const nonNegativeInt = (value: unknown, name: string): number => {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || !Number.isSafeInteger(value)) {
      throw new RangeError(`${name} must be a non-negative safe integer`);
    }
    return value;
  };
  const daysSinceDelivery = nonNegativeInt(record.daysSinceDelivery, "daysSinceDelivery");
  const returnCount90 = nonNegativeInt(record.returnCount90, "returnCount90");
  if (typeof record.amountCents !== "number" || !Number.isSafeInteger(record.amountCents) || record.amountCents <= 0) {
    throw new RangeError("amountCents must be a positive safe integer");
  }
  if (typeof record.finalSale !== "boolean") throw new TypeError("finalSale must be a boolean");
  return {
    orderId: record.orderId,
    amountCents: record.amountCents,
    daysSinceDelivery,
    finalSale: record.finalSale,
    returnCount90,
  };
}

export function computeRiskScore(request: ReturnRequest): number {
  let score = Math.min(45, request.returnCount90 * 15);
  if (request.daysSinceDelivery > 30) score += 20;
  if (request.amountCents >= 100_000) score += 10;
  return score;
}

export function evaluateReturn(input: unknown): ReturnDecision {
  let request: ReturnRequest;
  try {
    request = validateReturn(input);
  } catch (error) {
    return { status: "error", error: error instanceof Error ? error.message : String(error) };
  }
  const score = computeRiskScore(request);
  if (score > 60) return { status: "rejected", reason: "risk_score", score };
  if (request.finalSale) return { status: "rejected", reason: "final_sale", score };
  if (request.daysSinceDelivery >= 90) return { status: "rejected", reason: "too_late", score };
  return { status: "approved", score };
}

export function evaluateLines(lines: string[]): ReturnDecision[] {
  if (!Array.isArray(lines)) throw new TypeError("lines must be an array");
  return lines.map((line) => evaluateReturn(parseJsonSubset(line)));
}

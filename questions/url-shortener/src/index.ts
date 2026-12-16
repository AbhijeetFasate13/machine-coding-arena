import { createHash } from "node:crypto";

export type UrlShortenerErrorCode =
  | "INVALID_BASE_URL"
  | "INVALID_URL"
  | "INVALID_CODE"
  | "INVALID_TTL"
  | "CODE_TAKEN";

export class UrlShortenerError extends Error {
  readonly code: UrlShortenerErrorCode;
  constructor(code: UrlShortenerErrorCode, message: string) {
    super(message);
    this.name = "UrlShortenerError";
    this.code = code;
  }
}

export interface UrlShortenerOptions {
  baseUrl: string;
  now?: () => number;
  hash?: (url: string) => string;
}

export interface ShortenOptions {
  customCode?: string;
  ttlMs?: number;
}

export interface ShortLink {
  code: string;
  url: string;
  shortUrl: string;
  createdAt: number;
  expiresAt: number | null;
}

export interface LinkStats {
  code: string;
  url: string;
  shortUrl: string;
  clicks: number;
  createdAt: number;
  expiresAt: number | null;
  lastAccessedAt: number | null;
}

interface Record_ {
  code: string;
  url: string;
  createdAt: number;
  expiresAt: number | null;
  clicks: number;
  lastAccessedAt: number | null;
  custom: boolean;
}

const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const CUSTOM_RE = /^[A-Za-z0-9_-]{3,32}$/;
const HEX_RE = /^[0-9a-fA-F]+$/;

function defaultHash(url: string): string {
  return createHash("sha256").update(url, "utf8").digest("hex");
}

function toBase62(hex: string): string {
  let n = BigInt(`0x${hex}`);
  if (n === 0n) return "0";
  let out = "";
  while (n > 0n) {
    out = BASE62[Number(n % 62n)]! + out;
    n /= 62n;
  }
  return out;
}

export class UrlShortener {
  private readonly baseUrl: string;
  private readonly now: () => number;
  private readonly hash: (url: string) => string;
  private readonly links = new Map<string, Record_>();
  private readonly byUrl = new Map<string, string>(); // url -> generated code

  constructor(options: UrlShortenerOptions) {
    if (!options || typeof options !== "object") {
      throw new UrlShortenerError("INVALID_BASE_URL", "baseUrl is required");
    }
    const raw = typeof options.baseUrl === "string" ? options.baseUrl.trim() : "";
    let parsed: URL | undefined;
    try {
      parsed = new URL(raw);
    } catch {
      parsed = undefined;
    }
    if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:") || !parsed.hostname) {
      throw new UrlShortenerError("INVALID_BASE_URL", "baseUrl must be an absolute http/https URL");
    }
    this.baseUrl = raw.replace(/\/+$/, "");
    this.now = options.now ?? (() => Date.now());
    this.hash = options.hash ?? defaultHash;
  }

  shorten(_url: string, _options: ShortenOptions = {}): ShortLink {
    throw new Error("Not implemented: shorten");
  }

  resolve(_code: string): string | null {
    throw new Error("Not implemented: resolve");
  }

  getStats(_code: string): LinkStats | null {
    throw new Error("Not implemented: getStats");
  }

  delete(_code: string): boolean {
    throw new Error("Not implemented: delete");
  }

  private live(code: string, now: number): Record_ | undefined {
    const record = this.links.get(code);
    if (!record) return undefined;
    if (record.expiresAt !== null && now >= record.expiresAt) {
      this.remove(record);
      return undefined;
    }
    return record;
  }

  private remove(record: Record_): void {
    this.links.delete(record.code);
    if (!record.custom && this.byUrl.get(record.url) === record.code) {
      this.byUrl.delete(record.url);
    }
  }

  private snapshot(record: Record_): ShortLink {
    return {
      code: record.code,
      url: record.url,
      shortUrl: `${this.baseUrl}/${record.code}`,
      createdAt: record.createdAt,
      expiresAt: record.expiresAt,
    };
  }
}

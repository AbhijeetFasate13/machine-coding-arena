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

  shorten(url: string, options: ShortenOptions = {}): ShortLink {
    if (typeof url !== "string") {
      throw new UrlShortenerError("INVALID_URL", "url must be a string");
    }
    const trimmed = url.trim();
    let parsed: URL | undefined;
    try {
      parsed = new URL(trimmed);
    } catch {
      parsed = undefined;
    }
    if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:") || !parsed.hostname) {
      throw new UrlShortenerError("INVALID_URL", "url must be an absolute http/https URL with a hostname");
    }
    const { customCode, ttlMs } = options ?? {};
    if (customCode !== undefined && (typeof customCode !== "string" || !CUSTOM_RE.test(customCode))) {
      throw new UrlShortenerError("INVALID_CODE", "customCode must match ^[A-Za-z0-9_-]{3,32}$");
    }
    if (ttlMs !== undefined && (!Number.isInteger(ttlMs) || ttlMs <= 0)) {
      throw new UrlShortenerError("INVALID_TTL", "ttlMs must be a positive integer");
    }

    const now = this.now();

    if (customCode !== undefined) {
      const existing = this.live(customCode, now);
      if (existing) {
        if (existing.url === trimmed) return this.snapshot(existing);
        throw new UrlShortenerError("CODE_TAKEN", `code ${customCode} is already taken`);
      }
      const record: Record_ = {
        code: customCode,
        url: trimmed,
        createdAt: now,
        expiresAt: ttlMs !== undefined ? now + ttlMs : null,
        clicks: 0,
        lastAccessedAt: null,
        custom: true,
      };
      this.links.set(customCode, record);
      return this.snapshot(record);
    }

    const existingCode = this.byUrl.get(trimmed);
    if (existingCode !== undefined) {
      const existing = this.live(existingCode, now);
      if (existing && !existing.custom) return this.snapshot(existing);
      this.byUrl.delete(trimmed);
    }

    const hex = this.hash(trimmed);
    if (typeof hex !== "string" || hex.length === 0 || hex.length % 2 !== 0 || !HEX_RE.test(hex)) {
      throw new TypeError("hash must return a non-empty even-length hex string");
    }
    const base = toBase62(hex).padStart(7, "0").slice(0, 7);
    let code = base;
    let suffix = 2;
    while (this.live(code, now)) {
      code = `${base}-${suffix}`;
      suffix += 1;
    }
    const record: Record_ = {
      code,
      url: trimmed,
      createdAt: now,
      expiresAt: ttlMs !== undefined ? now + ttlMs : null,
      clicks: 0,
      lastAccessedAt: null,
      custom: false,
    };
    this.links.set(code, record);
    this.byUrl.set(trimmed, code);
    return this.snapshot(record);
  }

  resolve(code: string): string | null {
    if (typeof code !== "string" || code.length === 0) return null;
    const record = this.live(code, this.now());
    if (!record) return null;
    record.clicks += 1;
    record.lastAccessedAt = this.now();
    return record.url;
  }

  getStats(code: string): LinkStats | null {
    if (typeof code !== "string" || code.length === 0) return null;
    const record = this.live(code, this.now());
    if (!record) return null;
    return {
      code: record.code,
      url: record.url,
      shortUrl: `${this.baseUrl}/${record.code}`,
      clicks: record.clicks,
      createdAt: record.createdAt,
      expiresAt: record.expiresAt,
      lastAccessedAt: record.lastAccessedAt,
    };
  }

  delete(code: string): boolean {
    if (typeof code !== "string" || code.length === 0) return false;
    const record = this.live(code, this.now());
    if (!record) return false;
    this.remove(record);
    return true;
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

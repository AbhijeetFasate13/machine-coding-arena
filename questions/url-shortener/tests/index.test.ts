import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { UrlShortener, UrlShortenerError } from "../src/index.js";

const ALPHA = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

function expectedCode(url: string): string {
  const hex = createHash("sha256").update(url, "utf8").digest("hex");
  let n = BigInt(`0x${hex}`);
  let out = "";
  while (n > 0n) {
    out = ALPHA[Number(n % 62n)]! + out;
    n /= 62n;
  }
  return out.padStart(7, "0").slice(0, 7);
}

function make(now = () => 1000, extra: object = {}): UrlShortener {
  return new UrlShortener({ baseUrl: "https://sho.rt/", now, ...extra });
}

function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(UrlShortenerError);
    return (error as UrlShortenerError).code;
  }
  throw new Error("expected throw");
}

describe("configuration and validation", () => {
  it("rejects invalid base URLs", () => {
    for (const baseUrl of ["", "not a url", "ftp://x.test", "/relative", "https://"]) {
      expect(() => new UrlShortener({ baseUrl })).toThrow(UrlShortenerError);
    }
    expect(codeOf(() => new UrlShortener({ baseUrl: "ftp://x.test" }))).toBe("INVALID_BASE_URL");
  });

  it("rejects invalid long URLs", () => {
    const s = make();
    for (const url of ["", "  ", "example.com", "ftp://x.test/a", "https://"]) {
      expect(codeOf(() => s.shorten(url))).toBe("INVALID_URL");
    }
  });

  it("trims the URL and base URL trailing slashes", () => {
    const s = make();
    const link = s.shorten("  https://example.com/a  ");
    expect(link.url).toBe("https://example.com/a");
    expect(link.shortUrl).toBe(`https://sho.rt/${link.code}`);
  });

  it("validates custom codes and ttl", () => {
    const s = make();
    for (const customCode of ["ab", "has space", "x".repeat(33), "bad!code"]) {
      expect(codeOf(() => s.shorten("https://example.com", { customCode }))).toBe("INVALID_CODE");
    }
    for (const ttlMs of [0, -5, 1.5, Number.NaN]) {
      expect(codeOf(() => s.shorten("https://example.com", { ttlMs }))).toBe("INVALID_TTL");
    }
  });

  it("rejects a custom hash that is not even-length hex", () => {
    const s = make(() => 0, { hash: () => "xyz" });
    expect(() => s.shorten("https://example.com")).toThrow(TypeError);
    const s2 = make(() => 0, { hash: () => "abc" });
    expect(() => s2.shorten("https://example.com")).toThrow(TypeError);
  });
});

describe("generated codes", () => {
  it("derives the documented base62 code deterministically", () => {
    const s = make();
    const url = "https://example.com/a/long/path";
    const link = s.shorten(url);
    expect(link.code).toBe(expectedCode(url));
    expect(link.code).toHaveLength(7);
    expect(link).toMatchObject({ createdAt: 1000, expiresAt: null });
    // A fresh instance derives the same code.
    expect(make().shorten(url).code).toBe(link.code);
  });

  it("is idempotent per URL and ignores a later ttl", () => {
    let time = 1000;
    const s = make(() => time);
    const first = s.shorten("https://example.com/a", { ttlMs: 5000 });
    time = 2000;
    const second = s.shorten("https://example.com/a", { ttlMs: 99999 });
    expect(second).toEqual(first);
  });

  it("suffixes colliding generated codes with -2, -3, ...", () => {
    const s = make(() => 0, { hash: () => "00ff" });
    const a = s.shorten("https://example.com/a");
    const b = s.shorten("https://example.com/b");
    const c = s.shorten("https://example.com/c");
    expect(a.code).not.toBe(b.code);
    expect(b.code).toBe(`${a.code}-2`);
    expect(c.code).toBe(`${a.code}-3`);
    expect(s.resolve(a.code)).toBe("https://example.com/a");
    expect(s.resolve(b.code)).toBe("https://example.com/b");
  });
});

describe("custom aliases", () => {
  it("creates, reuses for the same URL, and rejects for another URL", () => {
    const s = make();
    const alias = s.shorten("https://example.com/docs", { customCode: "docs" });
    expect(alias.shortUrl).toBe("https://sho.rt/docs");
    expect(s.shorten("https://example.com/docs", { customCode: "docs" })).toEqual(alias);
    expect(codeOf(() => s.shorten("https://example.com/other", { customCode: "docs" }))).toBe("CODE_TAKEN");
  });
});

describe("expiry, resolve, stats, delete", () => {
  it("expires exactly at expiresAt and frees the code", () => {
    let time = 1000;
    const s = make(() => time);
    const link = s.shorten("https://example.com/a", { ttlMs: 1000 });
    expect(link.expiresAt).toBe(2000);

    time = 1999;
    expect(s.resolve(link.code)).toBe("https://example.com/a");
    time = 2000;
    expect(s.resolve(link.code)).toBeNull();
    expect(s.getStats(link.code)).toBeNull();
    expect(s.delete(link.code)).toBe(false);

    const reused = s.shorten("https://example.com/b", { customCode: link.code });
    expect(reused.code).toBe(link.code);
  });

  it("counts clicks and lastAccessedAt only on resolve", () => {
    let time = 1000;
    const s = make(() => time);
    const link = s.shorten("https://example.com/a");
    expect(s.getStats(link.code)).toMatchObject({ clicks: 0, lastAccessedAt: null });

    time = 1500;
    s.resolve(link.code);
    time = 1800;
    s.resolve(link.code);
    expect(s.getStats(link.code)).toMatchObject({ clicks: 2, lastAccessedAt: 1800 });
    // getStats does not mutate.
    expect(s.getStats(link.code)!.clicks).toBe(2);
  });

  it("returns null/false for unknown or malformed codes", () => {
    const s = make();
    expect(s.resolve("nope")).toBeNull();
    expect(s.resolve("")).toBeNull();
    expect(s.getStats("nope")).toBeNull();
    expect(s.delete("nope")).toBe(false);
  });

  it("delete frees a code and generated links are independent of aliases", () => {
    const s = make();
    const generated = s.shorten("https://example.com/a");
    const alias = s.shorten("https://example.com/a", { customCode: "alias-a" });
    s.resolve(generated.code);
    s.resolve(alias.code);
    s.resolve(alias.code);

    expect(s.getStats(generated.code)!.clicks).toBe(1);
    expect(s.getStats(alias.code)!.clicks).toBe(2);

    expect(s.delete(alias.code)).toBe(true);
    expect(s.resolve(alias.code)).toBeNull();
    expect(s.resolve(generated.code)).toBe("https://example.com/a");
    // Deleting the alias does not disturb the generated link for the same URL.
    expect(s.shorten("https://example.com/a")).toEqual(generated);
  });

  it("returns snapshots that cannot mutate stored state", () => {
    const s = make();
    const link = s.shorten("https://example.com/a");
    link.code = "hacked";
    expect(s.resolve(expectedCode("https://example.com/a"))).toBe("https://example.com/a");
  });
});

# URL Shortener Service

**Medium · 60 minutes · Build · Backend, Database, System Design, Hashing, Caching**

A marketing team needs short links for campaigns. Every link must be stable:
the same long URL should produce the same generated code, and a custom alias
must never steal another destination. Links can expire, clicks must be counted,
and short codes must be derived from a real hash rather than a random counter so
that any instance can reproduce them.

## What you are building

Implement `UrlShortener` in `src/index.ts`. It stores links in memory, derives
generated codes from `SHA-256`, resolves them to their destination, tracks
access counts, and supports custom aliases, TTL expiry, deletion, and stats.

### Generated codes

- Hash the trimmed URL with `SHA-256` over its UTF-8 bytes, producing a hex
  digest. Encode that digest as a base62 integer using the alphabet
  `0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz`.
- Left-pad the base62 string with `0` to 7 characters and take the first 7.
- If the resulting code is already taken by a different URL, append a suffix:
  `<base>-2`, then `<base>-3`, and so on, until a free code is found.
- Generated links are idempotent per URL: if this service already has a live
  generated link for the URL, `shorten` returns it unchanged. A new `ttlMs` is
  ignored in that case. Custom-alias links are independent of generated links.

### Expiry

- A link with `ttlMs` expires at `createdAt + ttlMs`. It is gone when
  `now >= expiresAt`.
- Expired links are treated as if they never existed: `resolve` and `getStats`
  return `null`, `delete` returns `false`, and a later `shorten` may reuse the
  code. Expired records are removed lazily.
- Without `ttlMs`, `expiresAt` is `null` and the link never expires.

## Public API

```ts
export type UrlShortenerErrorCode =
  | "INVALID_BASE_URL"
  | "INVALID_URL"
  | "INVALID_CODE"
  | "INVALID_TTL"
  | "CODE_TAKEN";

export class UrlShortenerError extends Error {
  readonly code: UrlShortenerErrorCode;
  constructor(code: UrlShortenerErrorCode, message: string);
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

export class UrlShortener {
  constructor(options: UrlShortenerOptions);
  shorten(url: string, options?: ShortenOptions): ShortLink;
  resolve(code: string): string | null;
  getStats(code: string): LinkStats | null;
  delete(code: string): boolean;
}
```

`options.now` defaults to `Date.now`. `options.hash` defaults to the SHA-256
digest and is injectable for tests: it receives the trimmed URL and must return
a non-empty, even-length hex string, otherwise `TypeError`.

## Requirements

### Configuration

- `baseUrl` must be an absolute `http` or `https` URL, otherwise
  `UrlShortenerError` with code `INVALID_BASE_URL`. Leading and trailing
  whitespace and trailing slashes are removed. `shortUrl` is
  `` `${baseUrl}/${code}` ``.
- `shorten` trims the URL, stores the trimmed value, and requires an absolute
  `http`/`https` URL with a hostname. Anything else throws `INVALID_URL`.
- `customCode` must match `^[A-Za-z0-9_-]{3,32}$`, otherwise `INVALID_CODE`.
- `ttlMs` must be a positive integer, otherwise `INVALID_TTL`.

### Shortening

- A custom alias already owned by the same URL returns the existing live link.
  A custom alias owned by a different live URL throws `CODE_TAKEN`.
- All other errors throw `UrlShortenerError` with the codes above. Error
  messages are not part of the contract.
- `ShortLink` is a snapshot. It does not include click counts.

### Resolving and stats

- `resolve` returns the destination URL and increments `clicks` and updates
  `lastAccessedAt` to the current clock value. Unknown, empty, malformed, or
  expired codes return `null`.
- `getStats` returns a snapshot without changing any counter. Unknown or expired
  codes return `null`.
- `delete` removes a live link and returns `true`, freeing the code for reuse.
  Unknown or expired codes return `false`.
- Generated and custom links have independent counters even when they point at
  the same URL.

## Examples

```ts
let time = 1_000;
const shortener = new UrlShortener({
  baseUrl: "https://sho.rt/",
  now: () => time,
});

const link = shortener.shorten("https://example.com/a/long/path", {
  ttlMs: 60_000,
});
// { code: "0Ab3xY9", shortUrl: "https://sho.rt/0Ab3xY9", createdAt: 1000,
//   expiresAt: 61000, url: "https://example.com/a/long/path" }

shortener.resolve(link.code); // "https://example.com/a/long/path"
shortener.getStats(link.code);
// { clicks: 1, lastAccessedAt: 1000, ... }

time = 61_000;
shortener.resolve(link.code); // null — expires when now >= expiresAt
shortener.getStats(link.code); // null

const alias = shortener.shorten("https://example.com/docs", {
  customCode: "docs",
});
alias.shortUrl; // "https://sho.rt/docs"
```

```ts
shortener.shorten("https://example.com/docs", { customCode: "docs" });
// returns the alias above

shortener.shorten("https://example.com/other", { customCode: "docs" });
// throws UrlShortenerError with code "CODE_TAKEN"
```

## Constraints

- Pure in-memory. No database, filesystem, network, or timers.
- No new dependencies. Use `node:crypto` for hashing.
- All links live in one process; no persistence across restarts.
- Use the injected clock for every timestamp and expiry decision.
- Do not use random values; generated codes depend only on the URL and state.
- Keep the public API exactly as specified — the tests import it directly.

## Running the tests

```bash
mc test url-shortener
```

Reference solution: `mc test url-shortener --solution`.

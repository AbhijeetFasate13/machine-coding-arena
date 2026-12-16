export interface AdmissionInput {
  authorId: string;
  content: string;
}

export type BlockReason = "ok" | "blocked_user" | "blocked_keyword" | "strike_limit";

export interface AdmissionResult {
  allowed: boolean;
  reason: BlockReason;
  matchedKeyword: string | null;
  strikes: number;
}

export interface ContentAdmissionOptions {
  strikeThreshold?: number;
}

const KEYWORD_RE = /^[a-z0-9][a-z0-9_-]*$/;

function normalizeKeyword(word: unknown): string {
  if (typeof word !== "string") throw new TypeError("keyword must be a string");
  const normalized = word.trim().toLowerCase();
  if (!KEYWORD_RE.test(normalized)) {
    throw new RangeError("keyword must be a single token of letters, digits, '-' or '_'");
  }
  return normalized;
}

function assertAuthor(authorId: unknown): asserts authorId is string {
  if (typeof authorId !== "string" || authorId.trim().length === 0) {
    throw new TypeError("authorId must be a non-empty string");
  }
}

export class ContentAdmissionService {
  private readonly strikeThreshold: number;
  private readonly keywords = new Set<string>();
  private readonly blockedUsers = new Set<string>();
  private readonly strikes = new Map<string, number>();

  constructor(options: ContentAdmissionOptions = {}) {
    const threshold = options.strikeThreshold ?? 3;
    if (!Number.isInteger(threshold) || threshold <= 0) {
      throw new RangeError("strikeThreshold must be a positive integer");
    }
    this.strikeThreshold = threshold;
  }

  addKeyword(word: string): void {
    this.keywords.add(normalizeKeyword(word));
  }

  removeKeyword(word: string): boolean {
    return this.keywords.delete(normalizeKeyword(word));
  }

  blockUser(authorId: string): void {
    assertAuthor(authorId);
    this.blockedUsers.add(authorId);
  }

  unblockUser(authorId: string): boolean {
    assertAuthor(authorId);
    const wasBlocked = this.blockedUsers.delete(authorId);
    this.strikes.delete(authorId);
    return wasBlocked;
  }

  isBlocked(authorId: string): boolean {
    assertAuthor(authorId);
    return this.blockedUsers.has(authorId) || this.strikeCount(authorId) >= this.strikeThreshold;
  }

  getStrikes(authorId: string): number {
    assertAuthor(authorId);
    return this.strikeCount(authorId);
  }

  check(input: AdmissionInput): AdmissionResult {
    if (!input || typeof input !== "object") throw new TypeError("input must be an object");
    assertAuthor(input.authorId);
    if (typeof input.content !== "string") throw new TypeError("content must be a string");

    const { authorId } = input;
    const strikes = this.strikeCount(authorId);

    if (this.blockedUsers.has(authorId) || strikes >= this.strikeThreshold) {
      return { allowed: false, reason: "blocked_user", matchedKeyword: null, strikes };
    }

    const matched = this.findMatch(input.content);
    if (!matched) {
      return { allowed: true, reason: "ok", matchedKeyword: null, strikes };
    }

    const next = strikes + 1;
    this.strikes.set(authorId, next);
    if (next >= this.strikeThreshold) {
      return { allowed: false, reason: "strike_limit", matchedKeyword: matched, strikes: next };
    }
    return { allowed: false, reason: "blocked_keyword", matchedKeyword: matched, strikes: next };
  }

  private strikeCount(authorId: string): number {
    return this.strikes.get(authorId) ?? 0;
  }

  private findMatch(content: string): string | null {
    if (this.keywords.size === 0 || content.length === 0) return null;
    const lowered = content.toLowerCase();
    // Sort for deterministic matchedKeyword reporting.
    const sorted = [...this.keywords].sort();
    for (const keyword of sorted) {
      let from = 0;
      while (from < lowered.length) {
        const index = lowered.indexOf(keyword, from);
        if (index === -1) break;
        const before = index === 0 ? "" : lowered[index - 1]!;
        const after = lowered[index + keyword.length] ?? "";
        const isWordChar = (ch: string): boolean => /[a-z0-9_]/.test(ch);
        if (!isWordChar(before) && !isWordChar(after)) return keyword;
        from = index + 1;
      }
    }
    return null;
  }
}

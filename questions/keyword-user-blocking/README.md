# Keyword and User Blocking

**Medium · 60 minutes · Build · Input Validation, State Management, Concurrency, Moderation**

A community platform admits posts only if the author is not blocked and the
content contains no configured keywords. Repeat offenders accumulate strikes
and are blocked automatically.

## What you are building

Implement `ContentAdmissionService` in `src/index.ts`. `check` is synchronous:
its read-modify-write of strike state must be atomic with respect to other
`check` calls.

## Public API

```ts
export interface AdmissionInput { authorId: string; content: string }
export type BlockReason = "ok" | "blocked_user" | "blocked_keyword" | "strike_limit";
export interface AdmissionResult {
  allowed: boolean;
  reason: BlockReason;
  matchedKeyword: string | null;
  strikes: number;
}
export class ContentAdmissionService {
  constructor(options?: { strikeThreshold?: number }); // default 3
  addKeyword(word: string): void;
  removeKeyword(word: string): boolean;
  blockUser(authorId: string): void;
  unblockUser(authorId: string): boolean;
  isBlocked(authorId: string): boolean;
  getStrikes(authorId: string): number;
  check(input: AdmissionInput): AdmissionResult;
}
```

## Requirements

- Keywords are normalized (trim + lowercase) and must be a single token
  matching `^[a-z0-9][a-z0-9_-]*$` after normalization, else throw.
  `removeKeyword` returns whether the keyword existed.
- Matching is case-insensitive and whole-word: a keyword matches when the
  characters immediately before and after the occurrence are not
  `[a-z0-9_]`. `cat` matches `"CAT!"` but not `"concatenate"`.
- `check` precedence:
  1. Explicitly blocked authors, or authors whose strikes reached the
     threshold, are rejected as `blocked_user` (no new strike is added).
  2. A keyword match adds exactly **one** strike per check (however many
     keywords hit) and rejects: `blocked_keyword` normally, `strike_limit`
     when this strike reaches the threshold.
  3. Otherwise `allowed: true`, `reason: "ok"`.
- `matchedKeyword` is the normalized matched keyword (`null` when none or
  when blocked as a user); `strikes` is the author's total after this call.
- `unblockUser` removes an explicit block **and resets strikes to 0**;
  it returns whether an explicit block existed. It also lifts a strike-limit
  block by clearing strikes.
- Validation: `strikeThreshold` a positive integer (`RangeError`); author ids
  non-empty strings and content a string (`TypeError`).

## Examples

```ts
const service = new ContentAdmissionService({ strikeThreshold: 2 });
service.addKeyword("spam");
service.check({ authorId: "u1", content: "buy SPAM now" });
// { allowed: false, reason: "blocked_keyword", matchedKeyword: "spam", strikes: 1 }
service.check({ authorId: "u1", content: "spam again" });
// { allowed: false, reason: "strike_limit", matchedKeyword: "spam", strikes: 2 }
service.check({ authorId: "u1", content: "hello" });
// { allowed: false, reason: "blocked_user", matchedKeyword: null, strikes: 2 }
```

## Constraints

- Pure in-memory, synchronous `check`, no dependencies.

## Running the tests

```bash
mc test keyword-user-blocking
```

Reference solution: `mc test keyword-user-blocking --solution`.

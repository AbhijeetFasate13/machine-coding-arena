# Comment Moderation

**Medium · 60 minutes · Debug · AI Coding, Debugging, Input Validation, State Management, Concurrency**

A community platform sends every reader comment through a moderation queue before it
becomes visible. Moderators approve or reject comments from a dashboard, and a bulk
importer occasionally feeds the queue malformed rows. The service below works for the
happy path, but production reports show invalid comments reaching the queue, decisions
that flip, batches that stop at the first bad row, and a dashboard that reorders
comments after every decision.

Repair `ModerationService` in `src/index.ts` so it matches this document. The tests
describe the exact behavior; the starter is deliberately plausible and deliberately
wrong in a few places.

## What you are building

An in-memory moderation service. Each comment moves through three states:

- `pending` — the initial state, before a moderator acts.
- `approved` — a moderator accepted the comment.
- `rejected` — a moderator rejected the comment.

A decision is final: a comment can never move from `approved` to `rejected` or the
reverse. Repeating the same decision is a no-op. Every comment is identified by a
caller-injected id, and all timestamps come from a caller-injected clock.

### Symptoms

- Comments that contain only spaces, or invisible control characters, are accepted
  and shown to moderators.
- Approving a comment that was already rejected succeeds, and the comment changes
  state.
- When two moderators act on the same comment at once, both actions report success.
- `submitBatch` throws as soon as one row is invalid, and the rows after it are never
  imported.
- Approving or rejecting a comment does not advance `updatedAt`, and the moderation
  dashboard lists comments newest-first even though it should list oldest-first.

## Public API

```ts
export type CommentState = "pending" | "approved" | "rejected";

export interface Comment {
  id: string;
  authorId: string;
  content: string;
  state: CommentState;
  createdAt: number;
  updatedAt: number;
}

export interface SubmitInput {
  authorId: string;
  content: string;
}

export interface BatchError {
  /** Index of the rejected input in the batch. */
  index: number;
  /** Message of the validation error. */
  message: string;
}

export interface SubmitBatchResult {
  accepted: Comment[];
  errors: BatchError[];
}

export type ModerationErrorCode = "NOT_FOUND" | "INVALID_TRANSITION";

export class ModerationError extends Error {
  readonly code: ModerationErrorCode;
  constructor(code: ModerationErrorCode, message: string);
}

export interface ModerationServiceOptions {
  /** Injected millisecond clock. Defaults to Date.now. */
  now?: () => number;
  /** Injected id generator. Defaults to an internal counter. */
  nextId?: () => string;
  /** Maximum content length after trimming. Defaults to 500. */
  maxContentLength?: number;
}

export class ModerationService {
  constructor(options?: ModerationServiceOptions);
  submitComment(input: SubmitInput): Comment;
  submitBatch(inputs: SubmitInput[]): SubmitBatchResult;
  approve(id: string): Promise<Comment>;
  reject(id: string): Promise<Comment>;
  getComment(id: string): Comment | undefined;
  listByState(state: CommentState): Comment[];
}
```

`approve` and `reject` are asynchronous because a real dashboard round-trips through
the network. Everything else is synchronous. The injected `now` and `nextId` must be
used for every timestamp and id so tests are deterministic.

## Requirements

### Validation

- `authorId` must be a non-empty string after trimming; otherwise throw
  `TypeError("authorId must be a non-empty string")`. Store the value exactly as
  provided.
- `content` must be a string; otherwise throw `TypeError("content must be a string")`.
- `content` is trimmed before validation and storage. The stored `Comment.content` is
  the trimmed value.
- After trimming, empty content throws `RangeError("content must not be empty")`.
- After trimming, content longer than `maxContentLength` throws
  `RangeError("content must not exceed <maxContentLength> characters")`. Length is
  measured in UTF-16 code units (`String.prototype.length`). Content exactly at the
  limit is accepted.
- After trimming, control characters other than newline (`\n`, U+000A) and tab
  (`\t`, U+0009) throw `RangeError("content must not contain control characters")`.
  This includes carriage return (`\r`), NUL, and DEL.
- The checks run in this order: type, empty, length, control characters.
- `maxContentLength` must be a positive integer; otherwise the constructor throws
  `RangeError("maxContentLength must be a positive integer")`.

### State transitions

- A submitted comment starts as `pending` with `createdAt` and `updatedAt` equal to
  `now()` at submission time.
- `approve` and `reject` are only legal from `pending`.
- A successful decision sets `state` and sets `updatedAt` to `now()`. `createdAt` and
  `content` never change.
- Repeating the current state (`approve` on an `approved` comment, `reject` on a
  `rejected` comment) is idempotent: it returns a copy of the comment unchanged and
  does not advance `updatedAt`.
- The opposite decision throws `ModerationError` with code `INVALID_TRANSITION` and
  message `cannot transition comment from <current> to <target>`. The comment must not
  change.
- An unknown id throws `ModerationError` with code `NOT_FOUND` and message
  `comment not found: <id>`.
- Both methods must perform their read-check-write atomically. Do not `await` between
  reading the comment and writing the decision. When `approve` and `reject` race on
  the same pending comment, exactly one fulfills and the other rejects with
  `INVALID_TRANSITION`.

### Reading and listing

- `getComment` returns a copy of the comment, or `undefined` for an unknown id.
- `listByState` returns copies of the comments in the given state, sorted by
  `createdAt` ascending. Comments with the same `createdAt` keep submission order
  (the order in which `submitComment` was called). Deciding a comment must not change
  its position in any list.
- Callers cannot mutate service state through a returned comment.

### Batch submission

- `submitBatch` validates and stores each input independently. An invalid entry is
  reported in `errors` and must not abort the rest of the batch.
- `accepted` contains the created comments in input order. `errors` contains
  `{ index, message }` entries in input order, where `index` is the zero-based position
  of the bad input and `message` is the validation error's message.
- `submitBatch([])` returns `{ accepted: [], errors: [] }`.
- A non-array argument throws `TypeError("inputs must be an array")`.

## Examples

```ts
let clock = 0;
const service = new ModerationService({
  now: () => clock,
  nextId: (() => {
    let next = 0;
    return () => `c-${++next}`;
  })(),
});

const first = service.submitComment({ authorId: "u-1", content: "  Hello  " });
// { id: "c-1", content: "Hello", state: "pending", createdAt: 0, updatedAt: 0 }

clock = 50;
await service.approve("c-1");
// { id: "c-1", content: "Hello", state: "approved", createdAt: 0, updatedAt: 50 }

await service.approve("c-1"); // idempotent, updatedAt stays 50

await service.reject("c-1"); // throws ModerationError { code: "INVALID_TRANSITION" }
```

```ts
const result = service.submitBatch([
  { authorId: "u-1", content: "first" },
  { authorId: "u-1", content: "   " },
  { authorId: "u-1", content: "second" },
]);
// result.accepted -> two comments, contents "first" and "second"
// result.errors   -> [{ index: 1, message: "content must not be empty" }]
```

```ts
const settled = await Promise.allSettled([
  service.approve("c-2"),
  service.reject("c-2"),
]);
// exactly one entry is "fulfilled"; the other is "rejected" with
// code INVALID_TRANSITION, and the stored state matches the winner.
```

## Constraints

- Pure in-memory. No database, filesystem, timers, or network.
- No new dependencies.
- Keep the public API exactly as specified; the tests import it directly.
- Do not use `Date.now()` or `crypto.randomUUID()` directly — use the injected clock
  and id generator.
- The starter compiles. Fix it rather than replacing the exported API.

## Running the tests

```bash
mc test comment-moderation
```

Reference solution: `mc test comment-moderation --solution`.

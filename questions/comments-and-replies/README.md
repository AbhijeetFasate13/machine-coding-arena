# Comments & Replies

**Easy · 45 minutes · Build · Backend, Database, System Design, Data Modeling, Concurrency**

A publishing platform is adding comments to its posts. Readers can reply to
comments, replies can nest, and authors can edit or delete their own comments.
Deleting a comment with replies must not orphan the conversation, so the service
keeps a tombstone instead of removing the row. It is in-memory and synchronous,
but it is called from many request handlers at once.

## What you are building

Implement `CommentService` in `src/index.ts`. It stores comments for many posts,
supports nested replies, paginates a post's comments with a stable cursor, and
returns a whole thread as a depth-first tree. Each comment has an `id`,
`postId`, `parentId` (`null` at the top level), `authorId`, trimmed `content`,
and injected-clock timestamps `createdAt`, `editedAt`, and `deletedAt`.

## Public API

```ts
export const MAX_COMMENT_LENGTH = 2000;

export interface Comment {
  id: string;
  postId: string;
  parentId: string | null;
  authorId: string;
  content: string;
  createdAt: number;
  editedAt: number | null;
  deletedAt: number | null;
}

export interface AddCommentInput {
  postId: string;
  authorId: string;
  content: string;
  parentId?: string | null;
}

export interface ListOptions { limit?: number; cursor?: string | null; }
export interface CommentPage { comments: Comment[]; nextCursor: string | null; }
export interface DeleteResult { id: string; mode: "removed" | "tombstoned"; }

export type CommentErrorCode =
  | "NOT_FOUND" | "FORBIDDEN" | "DELETED" | "INVALID_PARENT"
  | "INVALID_CONTENT" | "INVALID_INPUT" | "INVALID_CURSOR";

export class CommentError extends Error {
  readonly code: CommentErrorCode;
  constructor(code: CommentErrorCode, message: string);
}

export interface CommentServiceOptions { now?: () => number; id?: () => string; }

export class CommentService {
  constructor(options?: CommentServiceOptions);
  addComment(input: AddCommentInput): Comment;
  getComment(id: string): Comment | undefined;
  listByPost(postId: string, options?: ListOptions): CommentPage;
  getThread(commentId: string): Comment[];
  editComment(id: string, actorId: string, content: string): Comment;
  deleteComment(id: string, actorId: string): DeleteResult;
}
```

`options.now` defaults to `Date.now` and `options.id` defaults to a UUID. Tests
inject both. All methods are synchronous.

## Requirements

### Validation

- `postId` and `authorId` must be non-empty strings, otherwise `CommentError`
  with code `INVALID_INPUT`.
- Content is trimmed before storage. Blank content or content longer than
  `MAX_COMMENT_LENGTH` UTF-16 code units throws `INVALID_CONTENT`. Exactly
  `MAX_COMMENT_LENGTH` is accepted.
- Validation order for `addComment` is `postId`, `authorId`, content, then parent.
- `parentId` must reference an existing comment on the same post, and that
  comment must not be deleted. Any failure throws `INVALID_PARENT`. Omitted or
  `null` means a top-level comment.

### Reading

- `getComment` returns a snapshot, or `undefined` for an unknown or hard-deleted comment. Tombstones are returned.
- `listByPost` returns the post's comments oldest first, in insertion order, so
  a constant clock still produces a stable order. Tombstones are included. An
  unknown post returns `{ comments: [], nextCursor: null }`.
- `limit` defaults to `20` and must be an integer from `1` to `100`, otherwise
  `RangeError`. `nextCursor` is opaque: pass it back unchanged for the next
  page, or `null` when there are no more comments. A cursor pointing past the
  end returns an empty page. A syntactically invalid cursor throws
  `CommentError` with code `INVALID_CURSOR`.
- `getThread` returns the subtree rooted at the given comment in depth-first
  pre-order: the root first, then each direct reply's subtree, with direct
  replies in insertion order. Tombstones are included. An unknown comment
  throws `NOT_FOUND`.

### Editing and deleting

- Only the author may edit or delete. Lookup happens first (`NOT_FOUND`), then
  ownership (`FORBIDDEN`), then the deleted check (`DELETED`), then content
  validation.
- `editComment` trims and validates content and sets `editedAt` to the current
  clock value on every successful edit, even when the text is unchanged.
- `deleteComment` on a comment with at least one direct reply record (including
  a tombstoned reply) keeps a tombstone: `deletedAt` is set, `content` becomes
  `""`, and the record stays visible. The result mode is `"tombstoned"`.
- Deleting a comment with no replies removes it completely and returns mode
  `"removed"`. `getComment` then returns `undefined`.
- Deleting an already tombstoned comment throws `DELETED`. Editing or deleting a
  hard-deleted or unknown comment throws `NOT_FOUND`.

### Snapshots and concurrency

- Every returned comment, page, and thread is a fresh copy. Mutating a returned
  object or array must not change stored state.
- Methods perform their read-modify-write synchronously. Do not introduce
  `await` inside a method. Concurrent callers must observe a serialized history
  with unique ids and stable insertion order.

## Examples

```ts
let time = 0;
let nextId = 0;
const service = new CommentService({ now: () => time, id: () => `c-${++nextId}` });

const root = service.addComment({
  postId: "post-1",
  authorId: "alice",
  content: "  First!  ",
});
// { id: "c-1", parentId: null, content: "First!", createdAt: 0, ... }

time = 10;
const reply = service.addComment({
  postId: "post-1",
  authorId: "bob",
  content: "Welcome",
  parentId: root.id,
});
// { id: "c-2", parentId: "c-1", createdAt: 10, ... }

service.getThread(root.id).map((comment) => comment.id); // ["c-1", "c-2"]
service.listByPost("post-1", { limit: 1 });
// { comments: [root], nextCursor: "<opaque>" }

time = 20;
service.deleteComment(root.id, "alice"); // { id: "c-1", mode: "tombstoned" }
service.getComment(root.id); // { id: "c-1", content: "", deletedAt: 20, ... }
```

## Constraints

- Pure in-memory. No database, filesystem, network, or timers.
- No new dependencies.
- Use the injected clock and id generator; never call `Date.now()` or
  `crypto.randomUUID()` directly inside a method.
- Keep the public API exactly as specified — the tests import it directly.

## Running the tests

```bash
mc test comments-and-replies
```

Reference solution: `mc test comments-and-replies --solution`.

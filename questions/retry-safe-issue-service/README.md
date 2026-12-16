# Retry-Safe Issue Service

**Hard · 75 minutes · Build · API Design, Idempotency, Concurrency, HTTP, Pagination**

Your issue tracker is used by a mobile client that retries aggressively on flaky
networks, and by support engineers who edit the same issue at the same time.
Today a retried create produces duplicate issues and a slow save silently
overwrites a teammate's edit. You are building the HTTP API that makes retries
safe and concurrent edits explicit.

## What you are building

An Express application over an in-memory issue store. `createApp` receives an
injected clock, ID generator, and token directory, so every behavior is
deterministic. The store is a plain in-memory map; there is no database.

```ts
export type IssueStatus = "open" | "in_progress" | "closed";
export type IssuePriority = "low" | "medium" | "high";

export interface Issue {
  id: string;
  title: string;
  description: string;
  status: IssueStatus;
  priority: IssuePriority;
  ownerId: string;
  teamId: string;
  version: number; // 1 after creation, +1 on every successful PATCH
  createdAt: number;
  updatedAt: number;
}
```

Every issue is owned by the user who created it and belongs to a team. A user
may read or update an issue when they are the owner **or** a member of the
issue's team.

## Public API

```ts
import type { Express } from "express";

export interface Principal {
  userId: string;
  teamId: string;
}

export interface CreateAppOptions {
  /** Bearer token -> principal. Defaults to an empty directory. */
  tokens?: Record<string, Principal>;
  /** Millisecond clock. Defaults to Date.now. */
  now?: () => number;
  /** Issue ID generator. Defaults to randomUUID. */
  generateId?: () => string;
}

export function createApp(options?: CreateAppOptions): Express;
```

The app must never call `listen`. Tests drive it with `supertest`.

## Requirements

### Authentication and errors

- Every endpoint requires `Authorization: Bearer <token>`. A missing, malformed,
  or unknown token returns `401 { "error": "unauthorized" }`.
- All errors are JSON: `{ "error": "<code>" }`, plus the extra fields listed
  below.
- Malformed JSON bodies return `400 { "error": "invalid_json" }`.
- A body that is not a JSON object (for example an array) returns
  `400 { "error": "invalid_body" }`.

### `POST /issues`

- Requires a non-empty `Idempotency-Key` header. Missing or blank returns
  `400 { "error": "idempotency_key_required" }`; longer than 64 characters
  returns `400 { "error": "invalid_idempotency_key" }`.
- Body fields: `title` (required), `description` (optional, default `""`),
  `priority` (optional, default `"medium"`), `teamId` (optional, default the
  caller's team). Any other field is a validation error.
- `title` must be a string of 1–120 characters that is not only whitespace.
  `description` must be a string of at most 2000 characters. `priority` must be
  `"low"`, `"medium"`, or `"high"`. `teamId` must be a non-empty string.
  Violations return `422 { "error": "validation_error", "details": [string] }`
  with at least one entry.
- Creating an issue for a `teamId` other than the caller's team returns
  `403 { "error": "forbidden" }`.
- A new issue has `status: "open"`, `version: 1`, and
  `createdAt === updatedAt === now()`. Success is
  `201 { "issue": Issue }`.
- **Idempotency.** Keys are scoped to the authenticated user. The key is checked
  before the body is validated:
  - Same key + same body returns the original `201` response, including the
    original issue, with the header `Idempotent-Replayed: true`. No second issue
    is created.
  - Same key + a different body returns
    `409 { "error": "idempotency_conflict" }` and creates nothing.
  - Bodies are compared structurally: object key order and insignificant
    whitespace are ignored.
  - Only successful creations record a key. A rejected request does not consume
    the key.

### `GET /issues/:id`

- Unknown ID returns `404 { "error": "not_found" }`.
- The issue exists but the caller is neither the owner nor on the issue's team:
  `403 { "error": "forbidden" }`.
- Otherwise `200 { "issue": Issue }`.

### `PATCH /issues/:id`

- Updatable fields: `title`, `description`, `status`, `priority`. At least one
  must be present; otherwise `422 validation_error`. Unknown or immutable fields
  (including `id`, `ownerId`, `teamId`) are a `422 validation_error`. Field
  validation matches creation, and `status` must be one of the three statuses.
- **Optimistic concurrency.** The expected version comes from an `If-Match`
  header, a body `version`, or both. Both forms accept a positive integer, and
  the header may quote it (`If-Match: "3"` or `If-Match: 3`).
  - Neither present: `428 { "error": "precondition_required" }`.
  - Malformed value (including `*`): `400 { "error": "invalid_version" }`.
  - Both present and different: `409 { "error": "version_conflict" }`.
  - The expected version does not equal the current version:
    `412 { "error": "version_mismatch", "currentVersion": number }`.
- Check order: authentication, request validation (400/409/422/428), lookup
  (404), authorization (403), closed issue (409), version (412).
- A closed issue is terminal: any PATCH returns
  `409 { "error": "issue_closed" }`.
- Success returns `200 { "issue": Issue }` with `version + 1` and
  `updatedAt === now()`; `createdAt` never changes.

### `GET /issues?limit=&cursor=`

- `limit` defaults to `10` and must be an integer from `1` to `50`. Anything
  else returns `400 { "error": "invalid_limit" }`.
- `cursor` is opaque. A value this service did not issue returns
  `400 { "error": "invalid_cursor" }`.
- Only issues the caller can read are returned.
- Order is `createdAt` ascending, then `id` ascending (lexicographic).
- Response: `200 { "issues": Issue[], "nextCursor": string | null }`.
  `nextCursor` is `null` when the page is the last one; otherwise pass it back
  as `cursor` to receive the items strictly after the last item of this page.
- Paging is keyset-based: pages never overlap and never skip an existing issue.
  An issue created after the first page is returned only if it sorts after the
  cursor.

## Examples

```http
POST /issues
Authorization: Bearer token-alice
Idempotency-Key: create-1
Content-Type: application/json

{ "title": "Checkout retries create duplicate charges" }
```

```json
{
  "issue": {
    "id": "issue-001",
    "title": "Checkout retries create duplicate charges",
    "description": "",
    "status": "open",
    "priority": "medium",
    "ownerId": "alice",
    "teamId": "core",
    "version": 1,
    "createdAt": 1700000000000,
    "updatedAt": 1700000000000
  }
}
```

```http
PATCH /issues/issue-001
Authorization: Bearer token-alice
If-Match: "1"
Content-Type: application/json

{ "status": "in_progress" }
```

Returns the issue with `version: 2`. Repeating the same request with
`If-Match: "1"` returns `412` with `currentVersion: 2`.

```http
GET /issues?limit=2
```

```json
{ "issues": [ /* two issues */ ], "nextCursor": "WyJpc3N1ZS0wMDIiXQ" }
```

## Constraints

- Pure in-memory store. No database, filesystem, network, or external services.
- No new dependencies; `express` is already installed.
- Use the injected `now` and `generateId` for every timestamp and ID.
- Keep the public API exactly as specified; tests import it from `src/index.ts`.

## Running the tests

```bash
mc test retry-safe-issue-service
```

Reference solution: `mc test retry-safe-issue-service --solution`.

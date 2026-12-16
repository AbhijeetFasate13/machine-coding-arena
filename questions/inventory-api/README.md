# Inventory API

**Hard · 75 minutes · Debug · Debugging, Database, Authorization, Optimistic Concurrency, HTTP, MongoDB**

A warehouse team exposes an inventory service that stores items in MongoDB. The
repository layer was swapped for an in-memory adapter for this exercise, but the
HTTP service is the same code that runs against the real database. Support has
opened a cluster of tickets: items appear in the wrong account, versions never
move, and one customer's SKU collision took down the create endpoint.

## What you are building

You are repairing an existing Express service. The in-memory repository in
`src/index.ts` implements the same contract as the production MongoDB adapter:
async reads and writes, per-owner unique SKUs, soft deletes, and version-checked
replacement. Treat the adapter as the database — the defects are in the service
layer.

An item belongs to exactly one owner (the authenticated user). Owners are the
only principals that may read, list, update, or delete their items.

### Symptoms

- `GET /items` returns items created by other users.
- Anyone who knows an item ID can read, update, or delete another user's item.
- `PATCH` responses keep reporting the same `version`; retrying an update with
  an old version succeeds instead of failing.
- Creating an item whose SKU already exists returns `500` instead of a
  documented conflict.
- `PATCH` on a deleted item returns `200` and appears to modify it.
- When the repository rejects, `GET /items` returns `200` with an empty list and
  the other routes return `500`. The contract is `503`.

## Public API

```ts
import type { Express } from "express";

export interface Item {
  id: string;
  ownerId: string;
  sku: string;
  name: string;
  quantity: number;
  version: number;
  createdAt: number;
  updatedAt: number;
}

/** Stored shape. `deleted` never appears in an HTTP response. */
export interface ItemRecord extends Item {
  deleted: boolean;
}

export interface ItemFilter {
  ownerId?: string;
  sku?: string;
  includeDeleted?: boolean;
}

export interface ItemRepository {
  insert(record: ItemRecord): Promise<void>;
  findById(id: string): Promise<ItemRecord | undefined>;
  find(filter: ItemFilter): Promise<ItemRecord[]>;
  /** Version-checked overwrite. Returns false when the version does not match. */
  replace(id: string, record: ItemRecord, expectedVersion: number): Promise<boolean>;
  /** Soft delete. Returns false when the record is missing or already deleted. */
  delete(id: string): Promise<boolean>;
}

export class DuplicateSkuError extends Error {
  readonly sku: string;
}

export class StorageUnavailableError extends Error {}

export interface CreateAppOptions {
  /** Defaults to a fresh in-memory repository. */
  repository?: ItemRepository;
  /** Bearer token -> owner ID. Defaults to an empty directory. */
  tokens?: Record<string, string>;
  /** Millisecond clock. Defaults to Date.now. */
  now?: () => number;
  /** Item ID generator. Defaults to randomUUID. */
  generateId?: () => string;
}

export function createInMemoryRepository(): ItemRepository;
export function createApp(options?: CreateAppOptions): Express;
```

### Adapter contract

- `insert` throws `DuplicateSkuError` when a non-deleted record with the same
  `(ownerId, sku)` pair exists. Deleting an item frees its SKU.
- `find` excludes deleted records unless `includeDeleted` is true, and returns
  records ordered by `createdAt` then `id`, both ascending.
- `findById` returns deleted records too, so the service can tell a missing item
  from a deleted one.
- `replace` compares the stored `version` to `expectedVersion` and overwrites the
  whole document. It does not interpret `deleted`.
- Every adapter method returns copies, never internal references.
- The in-memory adapter never fails on its own. Production repositories reject
  with `StorageUnavailableError` when MongoDB is unreachable; tests simulate that
  by decorating the repository.

## Requirements

### Authentication and errors

- Every endpoint requires `Authorization: Bearer <token>`. Missing, malformed,
  or unknown tokens return `401 { "error": "unauthorized" }`.
- Errors are `{ "error": "<code>" }`, plus the extra fields listed below.
- Malformed JSON returns `400 { "error": "invalid_json" }`; a body that is not a
  JSON object returns `400 { "error": "invalid_body" }`.
- Any repository rejection with `StorageUnavailableError` returns
  `503 { "error": "storage_unavailable" }`. No route may swallow a storage
  failure or turn it into a `200` or `500`.

### `POST /items`

- Body: `sku` (required), `name` (required), `quantity` (optional, default `0`).
  Unknown fields are rejected.
- `sku` is a non-empty string of at most 64 characters that is not only
  whitespace. `name` is 1–120 characters and not only whitespace. `quantity` is
  an integer from `0` to `1_000_000`.
- Violations return `422 { "error": "validation_error", "details": [string] }`.
- A new item has `version: 1`, `deleted: false`, and
  `createdAt === updatedAt === now()`; the owner is the caller. Success is
  `201 { "item": Item }`.
- A duplicate `(ownerId, sku)` returns `409 { "error": "sku_conflict" }`. Two
  different owners may use the same SKU.

### `GET /items`

- Returns `200 { "items": Item[] }` containing only the caller's non-deleted
  items, ordered by `createdAt` ascending then `id` ascending.

### `GET /items/:id`

- Missing or deleted: `404 { "error": "not_found" }`.
- Exists but owned by someone else: `403 { "error": "forbidden" }`.
- Otherwise `200 { "item": Item }`.

### `PATCH /items/:id`

- Updatable fields: `name`, `quantity`. `sku` is immutable; supplying it or any
  unknown field returns `422 validation_error`. At least one updatable field is
  required.
- The expected version comes from an `If-Match` header, a body `version`, or
  both. Both accept a positive integer; the header may quote it (`"3"` or `3`).
  - Neither present: `428 { "error": "precondition_required" }`.
  - Malformed (including `*`): `400 { "error": "invalid_version" }`.
  - Both present and different: `409 { "error": "version_conflict" }`.
  - Stale: `412 { "error": "version_mismatch", "currentVersion": number }`.
- Check order: authentication, request validation (400/409/422/428), lookup
  (404), ownership (403), version (412).
- A successful update increments `version` by one, sets `updatedAt` to `now()`,
  preserves `createdAt`, and returns `200 { "item": Item }`.
- Updating a deleted item returns `404 not_found`; deleting an item makes it
  invisible to `GET /items`, `GET /items/:id`, and further updates.

### `DELETE /items/:id`

- Own item: `204` with no body. The item is soft-deleted.
- Missing or already deleted: `404 { "error": "not_found" }`.
- Owned by someone else: `403 { "error": "forbidden" }`.

## Examples

```http
POST /items
Authorization: Bearer token-alice
Content-Type: application/json

{ "sku": "WIDGET-1", "name": "Steel widget", "quantity": 12 }
```

```json
{
  "item": {
    "id": "item-001",
    "ownerId": "alice",
    "sku": "WIDGET-1",
    "name": "Steel widget",
    "quantity": 12,
    "version": 1,
    "createdAt": 1700000000000,
    "updatedAt": 1700000000000
  }
}
```

```http
PATCH /items/item-001
Authorization: Bearer token-alice
If-Match: "1"
Content-Type: application/json

{ "quantity": 10 }
```

Returns the item with `version: 2`. Repeating the request with `If-Match: "1"`
returns `412` with `currentVersion: 2`.

## Constraints

- No MongoDB, filesystem, network, or external services.
- No new dependencies; `express` is already installed.
- Use the injected `now` and `generateId` for every timestamp and ID.
- Keep the public API exactly as specified; tests import it from `src/index.ts`.

## Running the tests

```bash
mc test inventory-api
```

Reference solution: `mc test inventory-api --solution`.

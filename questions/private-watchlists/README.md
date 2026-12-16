# Persistent Private Watchlists

**Medium · 60 minutes · Debug · AI Coding, Debugging, Transactions, SQLite, Authorization, Data Persistence**

Watchlists are private: one user's movie list must be invisible and immutable
to everyone else. A privacy review found lists leaking across owners, duplicate
adds crashing with a raw database error, and cross-owner edits succeeding.

## What you are building

Repair `WatchlistService` in `src/index.ts`, a SQLite-backed service.

### Symptoms

- `listWatchlists` returns every user's lists; `getWatchlist` ignores the owner.
- Any user can add/remove movies, rename, or delete another user's list.
- Adding a movie that is already on the list throws a raw SQLite constraint
  error instead of being an idempotent no-op.
- Empty names/owners/movie ids are accepted.

## Public API

```ts
export interface Watchlist {
  id: number;
  ownerId: string;
  name: string;
  movieIds: string[];
  createdAt: number;
}
export class WatchlistService {
  constructor(options?: { dbPath?: string; now?: () => number });
  createWatchlist(ownerId: string, name: string): Watchlist;
  listWatchlists(ownerId: string): Watchlist[];
  getWatchlist(id: number, ownerId: string): Watchlist;
  addMovie(id: number, ownerId: string, movieId: string): Watchlist;
  removeMovie(id: number, ownerId: string, movieId: string): Watchlist;
  renameWatchlist(id: number, ownerId: string, name: string): Watchlist;
  deleteWatchlist(id: number, ownerId: string): boolean;
  close(): void;
}
```

## Requirements

- Every read/write is owner-scoped: a missing list throws an `Error` containing
  `not found`; another owner's list throws an `Error` containing `forbidden`
  (before any mutation). `deleteWatchlist` returns `false` for a missing list
  and throws `forbidden` for someone else's.
- `listWatchlists` returns only the caller's lists ordered by id, each with
  `movieIds` in insertion order (add time, then movie id).
- `addMovie` is idempotent (duplicate adds change nothing and never throw);
  `removeMovie` is idempotent too. Both return the updated list.
- Deletion removes the list and its memberships atomically (transaction +
  cascade), without touching other lists.
- Validation: owner, name, and movie ids are non-empty strings (`TypeError`);
  watchlist ids are positive integers (`TypeError`).
- Returned watchlists are detached snapshots. Data persists in the SQLite file
  across `close()`/reopen. Use parameterized SQL only.

## Examples

```ts
const service = new WatchlistService();
const list = service.createWatchlist("alice", "Favorites");
service.addMovie(list.id, "alice", "m1");
service.addMovie(list.id, "alice", "m1"); // no-op, still one entry
service.getWatchlist(list.id, "bob"); // throws "forbidden"
```

## Constraints

- `better-sqlite3` only; injected clock; close the service in tests.

## Running the tests

```bash
mc test private-watchlists
```

Reference solution: `mc test private-watchlists --solution`.

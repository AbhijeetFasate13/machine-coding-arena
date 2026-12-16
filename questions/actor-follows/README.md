# Actor Follows and Notifications

**Medium · 60 minutes · Debug · Debugging, Idempotency, Concurrency, Notifications, SQLite**

Users follow actors and expect exactly one inbox notice when a followed actor
appears in a newly imported movie. Retried imports, unfollows, and shared
external movie ids have been producing duplicate, missing, and misattributed
notices in production.

## What you are building

Repair `ActorFollowService` in `src/index.ts`, a SQLite-backed service with
`follow`, `unfollow`, `importMovie`, `getInbox`, and `getSubscribers`.

### Symptoms

- Following the same actor twice throws instead of being a no-op.
- Re-importing a movie sends followers a second notice for the same film.
- Importing a movie whose `externalId` already belongs to a different actor
  silently reassigns the movie and notifies the wrong audience.
- Unfollowing an actor leaves that actor's earlier notices in the inbox.
- Inbox results are cached by reference, so a caller that mutates a returned
  array corrupts what the next caller sees.

## Public API

```ts
export interface MovieInput { externalId: string; title: string }
export interface ImportedMovie {
  movieId: number;
  externalId: string;
  actorId: string;
  title: string;
  created: boolean;
}
export interface Notification {
  id: number;
  userId: string;
  actorId: string;
  movieId: number;
  externalId: string;
  title: string;
  createdAt: number;
}
export class MovieConflictError extends Error {
  readonly externalId: string;
  readonly existingActorId: string;
  readonly incomingActorId: string;
}
export class ActorFollowService {
  constructor(options?: { dbPath?: string; now?: () => number });
  follow(followerId: string, actorId: string): void;
  unfollow(followerId: string, actorId: string): void;
  importMovie(actorId: string, movie: MovieInput): ImportedMovie;
  getInbox(userId: string): Notification[];
  getSubscribers(actorId: string): string[];
  close(): void;
}
```

## Requirements

- Ids and titles must be non-empty strings (after trimming); otherwise throw
  `TypeError`.
- `follow` is idempotent. `getSubscribers` returns follower ids sorted
  ascending.
- `importMovie` is idempotent per `externalId` for the owning actor: a repeat
  import returns the existing movie with `created: false`, keeps the stored
  title/actor, and sends no new notifications.
- If `externalId` already belongs to a different actor, throw
  `MovieConflictError` and change nothing (no reassignment, no notices).
- A new movie notifies each current follower of that actor exactly once.
  Users who follow later receive no notice for earlier imports.
- The inbox is ordered newest first and every call returns detached copies:
  mutating a returned array or notification must not affect later reads.
- `unfollow` is idempotent, removes the subscription, and deletes that
  actor's pending notifications for the user; other actors' notices remain.
- Import + notification fan-out is atomic (a transaction). Data persists in
  the `dbPath` SQLite file across `close()`/reopen; `":memory:"` is the default.
- `close()` is idempotent. Use parameterized SQL only.

## Examples

```ts
const service = new ActorFollowService({ now: () => 1000 });
service.follow("amy", "actor-1");
service.importMovie("actor-1", { externalId: "m1", title: "First" }); // created: true
service.importMovie("actor-1", { externalId: "m1", title: "First" }); // created: false
service.getInbox("amy"); // exactly one notification
```

## Constraints

- `better-sqlite3` only; no new dependencies, no network.
- Use the injected clock for every timestamp.
- Close the service in tests; use temp files for restart tests.

## Running the tests

```bash
mc test actor-follows
```

Reference solution: `mc test actor-follows --solution`.

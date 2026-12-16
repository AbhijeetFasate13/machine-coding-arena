# Reservation Service Incident

**Medium · 60 minutes · Debug · AI Coding, Debugging, Concurrency, State Management**

A venue platform reserves seats and equipment for customers before payment. A hold
takes capacity off the shelf for a short TTL, a confirmation turns the hold into a
permanent reservation, and a cancellation puts the capacity back. After a traffic
spike the operations team found resources that were sold twice, holds that never
released their seats, and cancellations that refunded the wrong amount of capacity.

## What you are building

`src/index.ts` contains an in-memory `ReservationService`. It owns a fixed set of
resources, each with a positive integer capacity, and a set of holds. Every hold
belongs to exactly one user and one resource and carries a quantity.

Two quantities matter:

- `available(resourceId) = capacity - (sum of quantities of holds whose status is
  "held" or "confirmed")`.
- A hold expires at `createdAt + ttlMs`. Once `now >= expiresAt` the hold is
  expired and its quantity is returned to the resource exactly once.

The service is asynchronous because a production version writes each mutation to a
durable ledger. Time and hold ids are injected so tests are deterministic.

### Symptoms

- Under concurrent traffic, the sum of active hold quantities can exceed a
  resource's capacity.
- Two confirm requests for the same hold can both report success.
- Holds past their TTL still reduce availability, and a hold at the exact TTL
  boundary can be confirmed.
- Cancelling a multi-seat hold releases one seat instead of the whole quantity.
- A confirm or cancel attempted by a different user returns an error, yet the hold
  has already changed state.

## Public API

```ts
export type ReservationErrorCode =
  | "INVALID_USER"
  | "INVALID_QUANTITY"
  | "INVALID_TTL"
  | "RESOURCE_NOT_FOUND"
  | "HOLD_NOT_FOUND"
  | "INSUFFICIENT_CAPACITY"
  | "FORBIDDEN"
  | "HOLD_EXPIRED"
  | "HOLD_NOT_ACTIVE";

export class ReservationError extends Error {
  readonly code: ReservationErrorCode;
}

export interface ResourceDefinition {
  id: string;
  name: string;
  capacity: number;
}

export type HoldStatus = "held" | "confirmed" | "cancelled" | "expired";

export interface Hold {
  id: string;
  resourceId: string;
  userId: string;
  quantity: number;
  status: HoldStatus;
  createdAt: number;
  expiresAt: number;
}

export interface ResourceAvailability {
  resourceId: string;
  capacity: number;
  available: number;
}

export interface ReservationServiceOptions {
  now?: () => number;
  nextId?: () => string;
}

export class ReservationService {
  constructor(resources: readonly ResourceDefinition[], options?: ReservationServiceOptions);
  listResources(): ResourceAvailability[];
  availability(resourceId: string): ResourceAvailability;
  hold(resourceId: string, userId: string, quantity: number, ttlMs: number): Promise<Hold>;
  confirm(holdId: string, userId: string): Promise<Hold>;
  cancel(holdId: string, userId: string): Promise<Hold>;
  getHold(holdId: string): Hold | undefined;
}
```

`now` defaults to `Date.now`; `nextId` defaults to a monotonic `hold-N` generator.
Both must be used for every timestamp and id.

## Requirements

### Resources

- The constructor rejects a duplicate resource id, an empty id, or a capacity that
  is not a positive integer with `RangeError`.
- `listResources` returns one entry per resource sorted by `resourceId`
  lexicographically. `availability` returns a single entry.
- An unknown resource id in `availability` or `hold` throws `RESOURCE_NOT_FOUND`.
- Returned holds and availability objects are snapshots; mutating them must not
  change the service.

### Holds

- `hold` validates `userId` (non-empty string), `quantity` (positive integer), and
  `ttlMs` (positive integer), throwing the matching error code.
- A hold is rejected with `INSUFFICIENT_CAPACITY` when `quantity` exceeds the
  resource's current availability. Rejections leave state untouched.
- An accepted hold starts in status `"held"` with `createdAt = now()` and
  `expiresAt = createdAt + ttlMs`.
- Holds on different resources never affect each other.

### Expiry

- A hold is expired when `now >= expiresAt`. Expiry is lazy: every public method
  expires stale holds before it reads or decides.
- Expiring a hold sets its status to `"expired"` and returns its quantity to the
  resource exactly once. Confirmed holds never expire.
- An expired hold cannot be confirmed; `confirm` throws `HOLD_EXPIRED`.
- `cancel` on an already expired hold returns the hold unchanged.

### Confirm and cancel

- `confirm` and `cancel` require the caller to own the hold. A different user gets
  `FORBIDDEN` and the hold is unchanged.
- `confirm` only accepts a hold in status `"held"`. Any other status throws
  `HOLD_NOT_ACTIVE`, except an expired hold, which throws `HOLD_EXPIRED`.
- Confirmation keeps the quantity reserved (status `"confirmed"`); a confirmed
  hold cannot be cancelled or confirmed again (`HOLD_NOT_ACTIVE`).
- `cancel` releases the hold's full quantity and sets status `"cancelled"`.
  Cancelling a cancelled hold is idempotent: it returns the hold unchanged and
  releases nothing.
- Unknown hold ids throw `HOLD_NOT_FOUND`.

### Concurrency

- `hold`, `confirm`, and `cancel` are async, but the read-check-write section must
  be atomic. Do not leave an `await` between reading capacity/status and writing
  the result.
- Concurrent holds must never oversubscribe a resource.
- Exactly one of two concurrent confirms for the same hold may succeed; the other
  must reject with `HOLD_NOT_ACTIVE`.

## Examples

```ts
const service = new ReservationService(
  [{ id: "room-a", name: "Room A", capacity: 5 }],
  { now: () => 1_000, nextId: () => "hold-1" },
);

const hold = await service.hold("room-a", "alice", 3, 500);
// { id: "hold-1", resourceId: "room-a", userId: "alice", quantity: 3,
//   status: "held", createdAt: 1000, expiresAt: 1500 }

service.availability("room-a");
// { resourceId: "room-a", capacity: 5, available: 2 }

await service.cancel("hold-1", "alice");
service.availability("room-a").available; // 5
```

At `now = 1500` the hold above is expired: `confirm("hold-1", "alice")` throws
`HOLD_EXPIRED` and `availability` reports 5.

## Constraints

- Pure in-memory. No database, filesystem, or network.
- No new dependencies.
- Keep the public API exactly as specified; tests import it directly.
- Never use real timers or `Date.now` directly; use the injected clock.

## Running the tests

```bash
mc test reservation-service-incident
```

Reference solution: `mc test reservation-service-incident --solution`.

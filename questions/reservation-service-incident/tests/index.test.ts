import { beforeEach, describe, expect, it } from "vitest";
import {
  ReservationError,
  ReservationService,
  type Hold,
  type ReservationErrorCode,
  type ResourceDefinition,
} from "../src/index.js";

function createClock(start = 0) {
  let current = start;
  return {
    now: () => current,
    advance(ms: number) {
      current += ms;
    },
  };
}

function createIds(prefix = "hold") {
  let sequence = 0;
  return () => `${prefix}-${++sequence}`;
}

function rejectionCode(result: PromiseSettledResult<unknown>): string | undefined {
  if (result.status !== "rejected") return undefined;
  const reason: unknown = result.reason;
  return reason instanceof ReservationError ? reason.code : undefined;
}

const RESOURCES: ResourceDefinition[] = [
  { id: "room-a", name: "Room A", capacity: 5 },
  { id: "room-b", name: "Room B", capacity: 2 },
];

describe("ReservationService", () => {
  let clock: ReturnType<typeof createClock>;
  let service: ReservationService;

  beforeEach(() => {
    clock = createClock(1_000);
    service = new ReservationService(RESOURCES, {
      now: clock.now,
      nextId: createIds(),
    });
  });

  it("creates a hold and reports the remaining availability", async () => {
    const hold = await service.hold("room-a", "alice", 3, 500);

    expect(hold).toEqual({
      id: "hold-1",
      resourceId: "room-a",
      userId: "alice",
      quantity: 3,
      status: "held",
      createdAt: 1_000,
      expiresAt: 1_500,
    });
    expect(service.availability("room-a")).toEqual({
      resourceId: "room-a",
      capacity: 5,
      available: 2,
    });
    expect(service.getHold("hold-1")).toEqual(hold);
  });

  it("lists resources sorted by id with live availability", async () => {
    await service.hold("room-b", "alice", 1, 500);

    expect(service.listResources()).toEqual([
      { resourceId: "room-a", capacity: 5, available: 5 },
      { resourceId: "room-b", capacity: 2, available: 1 },
    ]);
  });

  const invalidHolds: Array<[string, () => Promise<Hold>, ReservationErrorCode]> = [
    ["zero quantity", () => service.hold("room-a", "alice", 0, 1_000), "INVALID_QUANTITY"],
    ["negative quantity", () => service.hold("room-a", "alice", -1, 1_000), "INVALID_QUANTITY"],
    ["fractional quantity", () => service.hold("room-a", "alice", 1.5, 1_000), "INVALID_QUANTITY"],
    ["NaN quantity", () => service.hold("room-a", "alice", Number.NaN, 1_000), "INVALID_QUANTITY"],
    ["zero ttl", () => service.hold("room-a", "alice", 1, 0), "INVALID_TTL"],
    ["empty user", () => service.hold("room-a", "", 1, 1_000), "INVALID_USER"],
    ["unknown resource", () => service.hold("room-z", "alice", 1, 1_000), "RESOURCE_NOT_FOUND"],
  ];

  it.each(invalidHolds)("rejects invalid hold input: %s", async (_label, action, code) => {
    await expect(action()).rejects.toMatchObject({ code });
  });

  it("rejects a hold that exceeds availability without changing state", async () => {
    await expect(service.hold("room-a", "alice", 6, 1_000)).rejects.toMatchObject({
      code: "INSUFFICIENT_CAPACITY",
    });
    expect(service.availability("room-a").available).toBe(5);
  });

  it("never oversubscribes a resource under concurrent holds", async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 4 }, () => service.hold("room-a", "alice", 2, 1_000)),
    );

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(2);
    expect(
      results
        .filter((result) => result.status === "rejected")
        .map((result) => rejectionCode(result)),
    ).toEqual(["INSUFFICIENT_CAPACITY", "INSUFFICIENT_CAPACITY"]);
    expect(service.availability("room-a").available).toBe(1);
  });

  it("releases capacity exactly when a hold reaches its expiry", async () => {
    await service.hold("room-a", "alice", 5, 1_000);

    clock.advance(999);
    expect(service.availability("room-a").available).toBe(0);
    expect(service.getHold("hold-1")?.status).toBe("held");

    clock.advance(1);
    expect(service.availability("room-a").available).toBe(5);
    expect(service.getHold("hold-1")?.status).toBe("expired");
  });

  it("refuses to confirm a hold at the exact expiry instant", async () => {
    await service.hold("room-a", "alice", 2, 1_000);

    clock.advance(1_000);
    await expect(service.confirm("hold-1", "alice")).rejects.toMatchObject({
      code: "HOLD_EXPIRED",
    });
    expect(service.getHold("hold-1")?.status).toBe("expired");
    expect(service.availability("room-a").available).toBe(5);
  });

  it("releases capacity when an expired hold is confirmed after the boundary", async () => {
    await service.hold("room-a", "alice", 5, 1_000);

    clock.advance(1_001);
    await expect(service.confirm("hold-1", "alice")).rejects.toMatchObject({
      code: "HOLD_EXPIRED",
    });
    expect(service.availability("room-a").available).toBe(5);
    await expect(service.hold("room-a", "bob", 5, 1_000)).resolves.toMatchObject({
      status: "held",
    });
  });

  it("keeps capacity reserved after confirmation", async () => {
    await service.hold("room-a", "alice", 2, 1_000);
    const confirmed = await service.confirm("hold-1", "alice");

    expect(confirmed.status).toBe("confirmed");
    expect(service.availability("room-a").available).toBe(3);
    await expect(service.confirm("hold-1", "alice")).rejects.toMatchObject({
      code: "HOLD_NOT_ACTIVE",
    });
    await expect(service.cancel("hold-1", "alice")).rejects.toMatchObject({
      code: "HOLD_NOT_ACTIVE",
    });
    expect(service.availability("room-a").available).toBe(3);
  });

  it("allows only one of two concurrent confirmations", async () => {
    await service.hold("room-a", "alice", 2, 1_000);

    const results = await Promise.allSettled([
      service.confirm("hold-1", "alice"),
      service.confirm("hold-1", "alice"),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(
      results
        .filter((result) => result.status === "rejected")
        .map((result) => rejectionCode(result)),
    ).toEqual(["HOLD_NOT_ACTIVE"]);
    expect(service.getHold("hold-1")?.status).toBe("confirmed");
    expect(service.availability("room-a").available).toBe(3);
  });

  it("restores the full quantity when a hold is cancelled", async () => {
    await service.hold("room-a", "alice", 3, 1_000);

    const cancelled = await service.cancel("hold-1", "alice");
    expect(cancelled.status).toBe("cancelled");
    expect(service.availability("room-a").available).toBe(5);
  });

  it("treats a repeated cancellation as a no-op", async () => {
    await service.hold("room-a", "alice", 1, 1_000);

    const first = await service.cancel("hold-1", "alice");
    const second = await service.cancel("hold-1", "alice");

    expect(first.status).toBe("cancelled");
    expect(second).toEqual(first);
    expect(service.availability("room-a").available).toBe(5);
  });

  it("refuses confirmation after cancellation", async () => {
    await service.hold("room-a", "alice", 2, 1_000);
    await service.cancel("hold-1", "alice");

    await expect(service.confirm("hold-1", "alice")).rejects.toMatchObject({
      code: "HOLD_NOT_ACTIVE",
    });
    expect(service.availability("room-a").available).toBe(5);
  });

  it("does not let another user confirm a hold", async () => {
    await service.hold("room-a", "alice", 2, 1_000);

    await expect(service.confirm("hold-1", "bob")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(service.getHold("hold-1")?.status).toBe("held");
    expect(service.availability("room-a").available).toBe(3);
    await expect(service.confirm("hold-1", "alice")).resolves.toMatchObject({
      status: "confirmed",
    });
  });

  it("does not let another user cancel a hold", async () => {
    await service.hold("room-a", "alice", 2, 1_000);

    await expect(service.cancel("hold-1", "bob")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(service.getHold("hold-1")?.status).toBe("held");
    expect(service.availability("room-a").available).toBe(3);
  });

  it("reports unknown holds and resources", async () => {
    await expect(service.confirm("missing", "alice")).rejects.toMatchObject({
      code: "HOLD_NOT_FOUND",
    });
    await expect(service.cancel("missing", "alice")).rejects.toMatchObject({
      code: "HOLD_NOT_FOUND",
    });
    expect(service.getHold("missing")).toBeUndefined();
    expect(() => service.availability("room-z")).toThrow(ReservationError);
  });

  it("isolates resources from each other", async () => {
    await service.hold("room-a", "alice", 4, 1_000);
    await service.hold("room-b", "bob", 2, 1_000);

    expect(service.availability("room-a").available).toBe(1);
    expect(service.availability("room-b").available).toBe(0);
    await expect(service.hold("room-b", "alice", 1, 1_000)).rejects.toMatchObject({
      code: "INSUFFICIENT_CAPACITY",
    });
  });

  it("rejects invalid resource definitions", () => {
    expect(
      () => new ReservationService([{ id: "x", name: "X", capacity: 0 }]),
    ).toThrow(RangeError);
    expect(
      () =>
        new ReservationService([
          { id: "x", name: "X", capacity: 1 },
          { id: "x", name: "Y", capacity: 1 },
        ]),
    ).toThrow(RangeError);
  });
});

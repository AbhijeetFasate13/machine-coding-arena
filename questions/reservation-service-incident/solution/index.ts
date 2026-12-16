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

  constructor(code: ReservationErrorCode, message: string) {
    super(message);
    this.name = "ReservationError";
    this.code = code;
  }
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

type Resource = {
  id: string;
  name: string;
  capacity: number;
};

function cloneHold(hold: Hold): Hold {
  return { ...hold };
}

export class ReservationService {
  private readonly resources = new Map<string, Resource>();
  private readonly holds = new Map<string, Hold>();
  private readonly reserved = new Map<string, number>();
  private readonly now: () => number;
  private readonly nextId: () => string;

  constructor(
    resources: readonly ResourceDefinition[],
    options: ReservationServiceOptions = {},
  ) {
    if (!Array.isArray(resources)) {
      throw new TypeError("resources must be an array");
    }
    for (const resource of resources) {
      if (!resource || typeof resource.id !== "string" || resource.id.length === 0) {
        throw new RangeError("resource id must be a non-empty string");
      }
      if (this.resources.has(resource.id)) {
        throw new RangeError(`duplicate resource id: ${resource.id}`);
      }
      if (!Number.isInteger(resource.capacity) || resource.capacity <= 0) {
        throw new RangeError(`resource ${resource.id} capacity must be a positive integer`);
      }
      this.resources.set(resource.id, {
        id: resource.id,
        name: resource.name,
        capacity: resource.capacity,
      });
      this.reserved.set(resource.id, 0);
    }

    if (options.now !== undefined && typeof options.now !== "function") {
      throw new TypeError("options.now must be a function");
    }
    if (options.nextId !== undefined && typeof options.nextId !== "function") {
      throw new TypeError("options.nextId must be a function");
    }
    this.now = options.now ?? (() => Date.now());

    let sequence = 0;
    this.nextId = options.nextId ?? (() => `hold-${++sequence}`);
  }

  listResources(): ResourceAvailability[] {
    this.sweepExpired();
    return [...this.resources.values()]
      .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0))
      .map((resource) => this.snapshot(resource));
  }

  availability(resourceId: string): ResourceAvailability {
    this.sweepExpired();
    return this.snapshot(this.requireResource(resourceId));
  }

  getHold(holdId: string): Hold | undefined {
    this.sweepExpired();
    const hold = this.holds.get(holdId);
    return hold ? cloneHold(hold) : undefined;
  }

  async hold(
    resourceId: string,
    userId: string,
    quantity: number,
    ttlMs: number,
  ): Promise<Hold> {
    assertUser(userId);
    assertQuantity(quantity);
    assertTtl(ttlMs);

    this.sweepExpired();
    const resource = this.requireResource(resourceId);
    const available = resource.capacity - (this.reserved.get(resourceId) ?? 0);
    if (quantity > available) {
      throw new ReservationError(
        "INSUFFICIENT_CAPACITY",
        `resource ${resourceId} has ${available} seats available, requested ${quantity}`,
      );
    }

    const createdAt = this.now();
    const hold: Hold = {
      id: this.nextId(),
      resourceId,
      userId,
      quantity,
      status: "held",
      createdAt,
      expiresAt: createdAt + ttlMs,
    };
    this.holds.set(hold.id, hold);
    this.reserved.set(resourceId, (this.reserved.get(resourceId) ?? 0) + quantity);

    await this.persist();
    return cloneHold(hold);
  }

  async confirm(holdId: string, userId: string): Promise<Hold> {
    assertUser(userId);
    this.sweepExpired();

    const hold = this.requireHold(holdId);
    if (hold.userId !== userId) {
      throw new ReservationError("FORBIDDEN", `hold ${holdId} belongs to another user`);
    }
    if (hold.status === "expired") {
      throw new ReservationError("HOLD_EXPIRED", `hold ${holdId} has expired`);
    }
    if (hold.status !== "held") {
      throw new ReservationError("HOLD_NOT_ACTIVE", `hold ${holdId} is ${hold.status}`);
    }

    hold.status = "confirmed";
    await this.persist();
    return cloneHold(hold);
  }

  async cancel(holdId: string, userId: string): Promise<Hold> {
    assertUser(userId);
    this.sweepExpired();

    const hold = this.requireHold(holdId);
    if (hold.userId !== userId) {
      throw new ReservationError("FORBIDDEN", `hold ${holdId} belongs to another user`);
    }
    if (hold.status === "cancelled" || hold.status === "expired") {
      return cloneHold(hold);
    }
    if (hold.status !== "held") {
      throw new ReservationError("HOLD_NOT_ACTIVE", `hold ${holdId} is ${hold.status}`);
    }

    hold.status = "cancelled";
    this.release(hold);

    await this.persist();
    return cloneHold(hold);
  }

  private sweepExpired(): void {
    const now = this.now();
    for (const hold of this.holds.values()) {
      if (hold.status === "held" && now >= hold.expiresAt) {
        hold.status = "expired";
        this.release(hold);
      }
    }
  }

  private release(hold: Hold): void {
    const reserved = this.reserved.get(hold.resourceId) ?? 0;
    this.reserved.set(hold.resourceId, Math.max(0, reserved - hold.quantity));
  }

  private snapshot(resource: Resource): ResourceAvailability {
    const reserved = this.reserved.get(resource.id) ?? 0;
    return {
      resourceId: resource.id,
      capacity: resource.capacity,
      available: Math.max(0, resource.capacity - reserved),
    };
  }

  private requireResource(resourceId: string): Resource {
    const resource = this.resources.get(resourceId);
    if (!resource) {
      throw new ReservationError("RESOURCE_NOT_FOUND", `unknown resource: ${resourceId}`);
    }
    return resource;
  }

  private requireHold(holdId: string): Hold {
    const hold = this.holds.get(holdId);
    if (!hold) {
      throw new ReservationError("HOLD_NOT_FOUND", `unknown hold: ${holdId}`);
    }
    return hold;
  }

  private async persist(): Promise<void> {
    await Promise.resolve();
  }
}

function assertUser(userId: string): void {
  if (typeof userId !== "string" || userId.length === 0) {
    throw new ReservationError("INVALID_USER", "userId must be a non-empty string");
  }
}

function assertQuantity(quantity: number): void {
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new ReservationError("INVALID_QUANTITY", "quantity must be a positive integer");
  }
}

function assertTtl(ttlMs: number): void {
  if (!Number.isInteger(ttlMs) || ttlMs <= 0) {
    throw new ReservationError("INVALID_TTL", "ttlMs must be a positive integer");
  }
}

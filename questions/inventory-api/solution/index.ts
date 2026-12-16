import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { randomUUID } from "node:crypto";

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
  replace(id: string, record: ItemRecord, expectedVersion: number): Promise<boolean>;
  delete(id: string): Promise<boolean>;
}

export class DuplicateSkuError extends Error {
  readonly sku: string;
  constructor(sku: string) {
    super(`duplicate sku: ${sku}`);
    this.name = "DuplicateSkuError";
    this.sku = sku;
  }
}

export class StorageUnavailableError extends Error {
  constructor(message = "storage unavailable") {
    super(message);
    this.name = "StorageUnavailableError";
  }
}

export interface CreateAppOptions {
  repository?: ItemRepository;
  tokens?: Record<string, string>;
  now?: () => number;
  generateId?: () => string;
}

export function createInMemoryRepository(): ItemRepository {
  const store = new Map<string, ItemRecord>();
  const copy = (r: ItemRecord): ItemRecord => ({ ...r });
  return {
    async insert(record) {
      for (const existing of store.values()) {
        if (!existing.deleted && existing.ownerId === record.ownerId && existing.sku === record.sku) {
          throw new DuplicateSkuError(record.sku);
        }
      }
      store.set(record.id, copy(record));
    },
    async findById(id) {
      const found = store.get(id);
      return found ? copy(found) : undefined;
    },
    async find(filter) {
      return [...store.values()]
        .filter((r) => filter.includeDeleted || !r.deleted)
        .filter((r) => filter.ownerId === undefined || r.ownerId === filter.ownerId)
        .filter((r) => filter.sku === undefined || r.sku === filter.sku)
        .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        .map(copy);
    },
    async replace(id, record, expectedVersion) {
      const current = store.get(id);
      if (!current || current.version !== expectedVersion) return false;
      store.set(id, copy(record));
      return true;
    },
    async delete(id) {
      const current = store.get(id);
      if (!current || current.deleted) return false;
      store.set(id, { ...current, deleted: true });
      return true;
    },
  };
}

function toPublic(record: ItemRecord): Item {
  const { deleted: _deleted, ...item } = record;
  return item;
}

type AuthedRequest = Request & { ownerId?: string };

function sendStorageError(res: Response, error: unknown): boolean {
  if (error instanceof StorageUnavailableError) {
    res.status(503).json({ error: "storage_unavailable" });
    return true;
  }
  return false;
}

function parseVersionHeader(raw: string | undefined): number | undefined | "invalid" {
  if (raw === undefined) return undefined;
  let value = raw.trim();
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    value = value.slice(1, -1).trim();
  }
  if (!/^\d+$/.test(value)) return "invalid";
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : "invalid";
}

function validateName(value: unknown, details: string[]): value is string {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > 120) {
    details.push("name must be a non-empty string of at most 120 characters");
    return false;
  }
  return true;
}

function validateQuantity(value: unknown, details: string[]): value is number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 1_000_000) {
    details.push("quantity must be an integer between 0 and 1000000");
    return false;
  }
  return true;
}

export function createApp(options: CreateAppOptions = {}): Express {
  const repository = options.repository ?? createInMemoryRepository();
  const tokens = options.tokens ?? {};
  const now = options.now ?? (() => Date.now());
  const generateId = options.generateId ?? (() => randomUUID());

  const app = express();
  app.disable("x-powered-by");

  app.use((req: AuthedRequest, res: Response, next: NextFunction) => {
    const header = req.get("authorization") ?? "";
    const match = /^Bearer (.+)$/.exec(header.trim());
    const ownerId = match ? tokens[match[1]!] : undefined;
    if (!match || ownerId === undefined) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    req.ownerId = ownerId;
    next();
  });

  app.use(express.json());
  app.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (error instanceof SyntaxError) {
      res.status(400).json({ error: "invalid_json" });
      return;
    }
    next(error);
  });

  function bodyObject(req: Request, res: Response): Record<string, unknown> | undefined {
    const body = req.body as unknown;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      res.status(400).json({ error: "invalid_body" });
      return undefined;
    }
    return body as Record<string, unknown>;
  }

  app.post("/items", async (req: AuthedRequest, res: Response) => {
    const body = bodyObject(req, res);
    if (!body) return;
    const details: string[] = [];
    for (const key of Object.keys(body)) {
      if (!["sku", "name", "quantity"].includes(key)) details.push(`unknown field: ${key}`);
    }
    const sku = body.sku;
    if (typeof sku !== "string" || sku.trim().length === 0 || sku.length > 64) {
      details.push("sku must be a non-empty string of at most 64 characters");
    }
    if (!validateName(body.name, details)) {
      // details already pushed
    }
    let quantity = 0;
    if (body.quantity !== undefined) {
      if (validateQuantity(body.quantity, details)) quantity = body.quantity as number;
    }
    if (details.length > 0) {
      res.status(422).json({ error: "validation_error", details });
      return;
    }
    const timestamp = now();
    const record: ItemRecord = {
      id: generateId(),
      ownerId: req.ownerId!,
      sku: sku as string,
      name: body.name as string,
      quantity,
      version: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
      deleted: false,
    };
    try {
      await repository.insert(record);
    } catch (error) {
      if (error instanceof DuplicateSkuError) {
        res.status(409).json({ error: "sku_conflict" });
        return;
      }
      if (sendStorageError(res, error)) return;
      res.status(500).json({ error: "internal_error" });
      return;
    }
    res.status(201).json({ item: toPublic(record) });
  });

  app.get("/items", async (req: AuthedRequest, res: Response) => {
    try {
      const records = await repository.find({ ownerId: req.ownerId });
      res.json({ items: records.map(toPublic) });
    } catch (error) {
      if (sendStorageError(res, error)) return;
      res.status(500).json({ error: "internal_error" });
    }
  });

  app.get("/items/:id", async (req: AuthedRequest, res: Response) => {
    try {
      const record = await repository.findById(String(req.params.id));
      if (!record || record.deleted) {
        res.status(404).json({ error: "not_found" });
        return;
      }
      if (record.ownerId !== req.ownerId) {
        res.status(403).json({ error: "forbidden" });
        return;
      }
      res.json({ item: toPublic(record) });
    } catch (error) {
      if (sendStorageError(res, error)) return;
      res.status(500).json({ error: "internal_error" });
    }
  });

  app.patch("/items/:id", async (req: AuthedRequest, res: Response) => {
    const body = bodyObject(req, res);
    if (!body) return;

    const details: string[] = [];
    for (const key of Object.keys(body)) {
      if (!["name", "quantity", "version"].includes(key)) details.push(`unknown or immutable field: ${key}`);
    }
    const hasName = body.name !== undefined;
    const hasQuantity = body.quantity !== undefined;
    if (!hasName && !hasQuantity) details.push("at least one of name or quantity is required");
    if (hasName) validateName(body.name, details);
    if (hasQuantity) validateQuantity(body.quantity, details);
    if (details.length > 0) {
      res.status(422).json({ error: "validation_error", details });
      return;
    }

    const headerVersion = parseVersionHeader(req.get("if-match"));
    let bodyVersion: number | undefined | "invalid";
    if (body.version !== undefined) {
      bodyVersion =
        typeof body.version === "number" && Number.isInteger(body.version) && body.version > 0
          ? body.version
          : "invalid";
    }
    if (headerVersion === "invalid" || bodyVersion === "invalid") {
      res.status(400).json({ error: "invalid_version" });
      return;
    }
    if (headerVersion !== undefined && bodyVersion !== undefined && headerVersion !== bodyVersion) {
      res.status(409).json({ error: "version_conflict" });
      return;
    }
    const expected = headerVersion ?? bodyVersion;
    if (expected === undefined) {
      res.status(428).json({ error: "precondition_required" });
      return;
    }

    try {
      const record = await repository.findById(String(req.params.id));
      if (!record || record.deleted) {
        res.status(404).json({ error: "not_found" });
        return;
      }
      if (record.ownerId !== req.ownerId) {
        res.status(403).json({ error: "forbidden" });
        return;
      }
      if (record.version !== expected) {
        res.status(412).json({ error: "version_mismatch", currentVersion: record.version });
        return;
      }
      const updated: ItemRecord = {
        ...record,
        ...(hasName ? { name: body.name as string } : {}),
        ...(hasQuantity ? { quantity: body.quantity as number } : {}),
        version: record.version + 1,
        updatedAt: now(),
      };
      const replaced = await repository.replace(record.id, updated, expected);
      if (!replaced) {
        res.status(412).json({ error: "version_mismatch", currentVersion: updated.version - 1 });
        return;
      }
      res.json({ item: toPublic(updated) });
    } catch (error) {
      if (sendStorageError(res, error)) return;
      res.status(500).json({ error: "internal_error" });
    }
  });

  app.delete("/items/:id", async (req: AuthedRequest, res: Response) => {
    try {
      const record = await repository.findById(String(req.params.id));
      if (!record || record.deleted) {
        res.status(404).json({ error: "not_found" });
        return;
      }
      if (record.ownerId !== req.ownerId) {
        res.status(403).json({ error: "forbidden" });
        return;
      }
      await repository.delete(record.id);
      res.status(204).end();
    } catch (error) {
      if (sendStorageError(res, error)) return;
      res.status(500).json({ error: "internal_error" });
    }
  });

  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: "not_found" });
  });

  return app;
}

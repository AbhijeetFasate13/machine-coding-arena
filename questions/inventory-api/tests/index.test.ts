import request from "supertest";
import { describe, expect, it } from "vitest";
import {
  createApp,
  createInMemoryRepository,
  StorageUnavailableError,
  type ItemRepository,
} from "../src/index.js";

let seq = 0;
function makeApp(extra: Partial<Parameters<typeof createApp>[0]> = {}) {
  seq = 0;
  return createApp({
    tokens: { "token-alice": "alice", "token-bob": "bob" },
    now: () => 1700,
    generateId: () => `item-${String(++seq).padStart(3, "0")}`,
    ...extra,
  });
}

const alice = { Authorization: "Bearer token-alice" };
const bob = { Authorization: "Bearer token-bob" };

async function create(app: ReturnType<typeof makeApp>, headers = alice, body: object = { sku: "WIDGET-1", name: "Steel widget", quantity: 12 }) {
  return request(app).post("/items").set(headers).send(body);
}

describe("auth and validation", () => {
  it("rejects missing or unknown tokens with 401", async () => {
    const app = makeApp();
    expect((await request(app).get("/items")).status).toBe(401);
    expect((await request(app).get("/items").set("Authorization", "Bearer nope")).status).toBe(401);
    expect((await request(app).get("/items").set(alice)).body).toEqual({ items: [] });
  });

  it("validates POST bodies with 422 details", async () => {
    const app = makeApp();
    for (const body of [
      { name: "No sku" },
      { sku: "   ", name: "x" },
      { sku: "S", name: "" },
      { sku: "S", name: "x", quantity: -1 },
      { sku: "S", name: "x", quantity: 1.5 },
      { sku: "S", name: "x", quantity: 2_000_000 },
      { sku: "S", name: "x", extra: 1 },
      { sku: "x".repeat(65), name: "x" },
    ]) {
      const res = await create(app, alice, body);
      expect(res.status, JSON.stringify(body)).toBe(422);
      expect(res.body.error).toBe("validation_error");
      expect(Array.isArray(res.body.details)).toBe(true);
    }
  });

  it("defaults quantity to 0 and returns 201 with version 1", async () => {
    const app = makeApp();
    const res = await create(app, alice, { sku: "A-1", name: "Anvil" });
    expect(res.status).toBe(201);
    expect(res.body.item).toMatchObject({
      id: "item-001",
      ownerId: "alice",
      quantity: 0,
      version: 1,
      createdAt: 1700,
      updatedAt: 1700,
    });
    expect(res.body.item.deleted).toBeUndefined();
  });

  it("returns 409 for a duplicate SKU per owner but allows other owners", async () => {
    const app = makeApp();
    expect((await create(app)).status).toBe(201);
    const dupe = await create(app);
    expect(dupe.status).toBe(409);
    expect(dupe.body).toEqual({ error: "sku_conflict" });
    expect((await create(app, bob)).status).toBe(201);
  });
});

describe("ownership", () => {
  it("lists only the caller's items", async () => {
    const app = makeApp();
    await create(app, alice, { sku: "A", name: "Alice item" });
    await create(app, bob, { sku: "B", name: "Bob item" });
    const aliceList = await request(app).get("/items").set(alice);
    expect(aliceList.body.items.map((i: { sku: string }) => i.sku)).toEqual(["A"]);
    const bobList = await request(app).get("/items").set(bob);
    expect(bobList.body.items.map((i: { sku: string }) => i.sku)).toEqual(["B"]);
  });

  it("forbids reading, patching, and deleting another owner's item", async () => {
    const app = makeApp();
    const created = await create(app);
    const id = created.body.item.id as string;

    expect((await request(app).get(`/items/${id}`).set(bob)).status).toBe(403);
    expect((await request(app).patch(`/items/${id}`).set(bob).set("If-Match", "1").send({ quantity: 1 })).status).toBe(403);
    expect((await request(app).delete(`/items/${id}`).set(bob)).status).toBe(403);
    expect((await request(app).get(`/items/${id}`).set(alice)).status).toBe(200);
  });

  it("returns 404 for missing items", async () => {
    const app = makeApp();
    expect((await request(app).get("/items/nope").set(alice)).status).toBe(404);
    expect((await request(app).delete("/items/nope").set(alice)).status).toBe(404);
  });
});

describe("optimistic concurrency", () => {
  it("increments version and rejects a stale retry with 412", async () => {
    const app = makeApp();
    const created = await create(app);
    const id = created.body.item.id as string;

    const patched = await request(app).patch(`/items/${id}`).set(alice).set("If-Match", '"1"').send({ quantity: 10 });
    expect(patched.status).toBe(200);
    expect(patched.body.item).toMatchObject({ quantity: 10, version: 2 });

    const stale = await request(app).patch(`/items/${id}`).set(alice).set("If-Match", "1").send({ quantity: 11 });
    expect(stale.status).toBe(412);
    expect(stale.body).toEqual({ error: "version_mismatch", currentVersion: 2 });
  });

  it("accepts a body version and detects header/body disagreement", async () => {
    const app = makeApp();
    const created = await create(app);
    const id = created.body.item.id as string;

    const byBody = await request(app).patch(`/items/${id}`).set(alice).send({ name: "New", version: 1 });
    expect(byBody.status).toBe(200);
    expect(byBody.body.item.version).toBe(3 - 1);

    const conflict = await request(app)
      .patch(`/items/${id}`)
      .set(alice)
      .set("If-Match", "2")
      .send({ name: "Newer", version: 1 });
    expect(conflict.status).toBe(409);
    expect(conflict.body).toEqual({ error: "version_conflict" });
  });

  it("requires a version (428) and rejects malformed versions (400)", async () => {
    const app = makeApp();
    const created = await create(app);
    const id = created.body.item.id as string;

    const missing = await request(app).patch(`/items/${id}`).set(alice).send({ quantity: 1 });
    expect(missing.status).toBe(428);

    const star = await request(app).patch(`/items/${id}`).set(alice).set("If-Match", "*").send({ quantity: 1 });
    expect(star.status).toBe(400);
    expect(star.body).toEqual({ error: "invalid_version" });
  });

  it("rejects sku edits and empty updates with 422", async () => {
    const app = makeApp();
    const created = await create(app);
    const id = created.body.item.id as string;

    const skuEdit = await request(app).patch(`/items/${id}`).set(alice).set("If-Match", "1").send({ sku: "NEW" });
    expect(skuEdit.status).toBe(422);
    const empty = await request(app).patch(`/items/${id}`).set(alice).set("If-Match", "1").send({});
    expect(empty.status).toBe(422);
  });
});

describe("deletion and storage failures", () => {
  it("soft-deletes: 204 once, then 404 everywhere, and frees the SKU", async () => {
    const app = makeApp();
    const created = await create(app);
    const id = created.body.item.id as string;

    const del = await request(app).delete(`/items/${id}`).set(alice);
    expect(del.status).toBe(204);
    expect(del.text).toBe("");

    expect((await request(app).get(`/items/${id}`).set(alice)).status).toBe(404);
    expect((await request(app).patch(`/items/${id}`).set(alice).set("If-Match", "1").send({ quantity: 1 })).status).toBe(404);
    expect((await request(app).delete(`/items/${id}`).set(alice)).status).toBe(404);
    expect((await create(app)).status).toBe(201);
  });

  it("maps storage failures to 503 on every route", async () => {
    const inner = createInMemoryRepository();
    const failing: ItemRepository = {
      insert: async (r) => { throw new StorageUnavailableError(); },
      findById: async (id) => inner.findById(id),
      find: async () => { throw new StorageUnavailableError(); },
      replace: async () => { throw new StorageUnavailableError(); },
      delete: async () => { throw new StorageUnavailableError(); },
    };
    const app = makeApp({ repository: failing });

    expect((await create(app)).status).toBe(503);
    const list = await request(app).get("/items").set(alice);
    expect(list.status).toBe(503);
    expect(list.body).toEqual({ error: "storage_unavailable" });
  });

  it("returns 400 for malformed JSON", async () => {
    const app = makeApp();
    const res = await request(app)
      .post("/items")
      .set(alice)
      .set("Content-Type", "application/json")
      .send("{not json");
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: "invalid_json" });
  });
});

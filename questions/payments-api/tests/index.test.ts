import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/index.js";

const dirs: string[] = [];

function make(dbPath?: string) {
  return createApp({ dbPath, now: () => 4242 });
}

afterEach(async () => {
  while (dirs.length) {
    const dir = dirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

async function createAccount(app: ReturnType<typeof make>, id = "acct-1") {
  const res = await request(app)
    .post("/accounts")
    .send({ id, ownerId: "owner-1", name: "Everyday" });
  expect(res.status).toBe(201);
  return res;
}

describe("accounts", () => {
  it("creates an account with a zero balance", async () => {
    const app = make();
    const res = await createAccount(app);
    expect(res.body.account).toEqual({
      id: "acct-1",
      ownerId: "owner-1",
      name: "Everyday",
      balanceCents: 0,
    });
    const fetched = await request(app).get("/accounts/acct-1");
    expect(fetched.body.account.balanceCents).toBe(0);
    const balance = await request(app).get("/accounts/acct-1/balance");
    expect(balance.body).toEqual({ accountId: "acct-1", balanceCents: 0 });
  });

  it("rejects duplicate ids with 409 and validates bodies", async () => {
    const app = make();
    await createAccount(app);
    const dupe = await request(app).post("/accounts").send({ id: "acct-1", ownerId: "o2", name: "Other" });
    expect(dupe.status).toBe(409);

    for (const body of [{ ownerId: "o", name: "n" }, { id: "x", name: "n" }, { id: "x", ownerId: "o" }, { id: "x", ownerId: "o", name: "n", nope: 1 }]) {
      const res = await request(app).post("/accounts").send(body);
      expect(res.status).toBe(422);
      expect(res.body.error).toBe("validation_error");
    }
  });

  it("404s unknown accounts on every route", async () => {
    const app = make();
    expect((await request(app).get("/accounts/nope")).status).toBe(404);
    expect((await request(app).get("/accounts/nope/balance")).status).toBe(404);
    expect((await request(app).get("/accounts/nope/payments")).status).toBe(404);
    expect(
      (await request(app).post("/accounts/nope/payments").send({ amountCents: 100 })).status,
    ).toBe(404);
  });
});

describe("payments", () => {
  it("credits and debits update the balance in order", async () => {
    const app = make();
    await createAccount(app);

    const credit = await request(app)
      .post("/accounts/acct-1/payments")
      .send({ amountCents: 1000, reference: "salary" });
    expect(credit.status).toBe(201);
    expect(credit.body.payment).toMatchObject({
      accountId: "acct-1",
      direction: "credit",
      amountCents: 1000,
      balanceAfterCents: 1000,
      reference: "salary",
      createdAt: 4242,
    });

    const debit = await request(app)
      .post("/accounts/acct-1/payments")
      .send({ direction: "debit", amountCents: 250 });
    expect(debit.body.payment.balanceAfterCents).toBe(750);

    expect((await request(app).get("/accounts/acct-1/balance")).body.balanceCents).toBe(750);
    const listed = await request(app).get("/accounts/acct-1/payments");
    expect(listed.body.payments.map((p: { amountCents: number }) => p.amountCents)).toEqual([1000, 250]);
  });

  it("rejects debits beyond the balance with 422 insufficient_funds", async () => {
    const app = make();
    await createAccount(app);
    const res = await request(app)
      .post("/accounts/acct-1/payments")
      .send({ direction: "debit", amountCents: 1 });
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ error: "insufficient_funds" });
    expect((await request(app).get("/accounts/acct-1/payments")).body.payments).toEqual([]);
  });

  it("validates payment bodies", async () => {
    const app = make();
    await createAccount(app);
    for (const body of [
      {},
      { amountCents: 0 },
      { amountCents: -5 },
      { amountCents: 1.5 },
      { amountCents: 100, direction: "sideways" },
      { amountCents: 100, extra: 1 },
    ]) {
      const res = await request(app).post("/accounts/acct-1/payments").send(body);
      expect(res.status, JSON.stringify(body)).toBe(422);
    }
    expect((await request(app).get("/accounts/acct-1/balance")).body.balanceCents).toBe(0);
  });

  it("replays an idempotent payment instead of applying it twice", async () => {
    const app = make();
    await createAccount(app);
    const body = { amountCents: 500, reference: "invoice-9" };
    const first = await request(app)
      .post("/accounts/acct-1/payments")
      .set("Idempotency-Key", "key-1")
      .send(body);
    expect(first.status).toBe(201);

    const replay = await request(app)
      .post("/accounts/acct-1/payments")
      .set("Idempotency-Key", "key-1")
      .send(body);
    expect(replay.status).toBe(200);
    expect(replay.body.payment.id).toBe(first.body.payment.id);
    expect((await request(app).get("/accounts/acct-1/balance")).body.balanceCents).toBe(500);

    const conflict = await request(app)
      .post("/accounts/acct-1/payments")
      .set("Idempotency-Key", "key-1")
      .send({ amountCents: 999 });
    expect(conflict.status).toBe(409);
  });

  it("keeps accounts independent", async () => {
    const app = make();
    await createAccount(app, "acct-1");
    await createAccount(app, "acct-2");
    await request(app).post("/accounts/acct-2/payments").send({ amountCents: 777 });
    expect((await request(app).get("/accounts/acct-1/balance")).body.balanceCents).toBe(0);
    expect((await request(app).get("/accounts/acct-2/balance")).body.balanceCents).toBe(777);
  });
});

describe("persistence", () => {
  it("persists accounts and payments across a restart on the same file", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "mc-payments-"));
    dirs.push(dir);
    const dbPath = path.join(dir, "arena.db");

    const first = make(dbPath);
    await createAccount(first);
    await request(first).post("/accounts/acct-1/payments").send({ amountCents: 1234 });

    const second = make(dbPath);
    expect((await request(second).get("/accounts/acct-1/balance")).body.balanceCents).toBe(1234);
    const payments = await request(second).get("/accounts/acct-1/payments");
    expect(payments.body.payments).toHaveLength(1);
  });
});

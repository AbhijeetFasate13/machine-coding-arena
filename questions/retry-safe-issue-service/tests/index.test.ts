import { describe, expect, it } from "vitest";
import request from "supertest";
import { createApp, type Principal } from "../src/index.js";

const TOKENS: Record<string, Principal> = {
  "token-alice": { userId: "alice", teamId: "core" },
  "token-bob": { userId: "bob", teamId: "core" },
  "token-carol": { userId: "carol", teamId: "ops" },
};

const START = 1_700_000_000_000;

function setup() {
  let current = START;
  let nextId = 0;
  const app = createApp({
    tokens: TOKENS,
    now: () => current,
    generateId: () => `issue-${String(++nextId).padStart(3, "0")}`,
  });
  return {
    app,
    now: () => current,
    advance(ms: number) {
      current += ms;
    },
  };
}

function auth(token: string): string {
  return `Bearer ${token}`;
}

function postIssue(
  app: ReturnType<typeof setup>["app"],
  token: string,
  body: Record<string, unknown>,
  key: string,
) {
  return request(app)
    .post("/issues")
    .set("Authorization", auth(token))
    .set("Idempotency-Key", key)
    .send(body);
}

async function createIssue(
  app: ReturnType<typeof setup>["app"],
  token: string,
  key: string,
  body: Record<string, unknown> = { title: "An issue" },
) {
  const response = await postIssue(app, token, body, key);
  expect(response.status).toBe(201);
  return response.body.issue as {
    id: string;
    version: number;
    createdAt: number;
    updatedAt: number;
  };
}

function patchIssue(
  app: ReturnType<typeof setup>["app"],
  token: string,
  id: string,
  body: Record<string, unknown>,
) {
  return request(app)
    .patch(`/issues/${id}`)
    .set("Authorization", auth(token))
    .send(body);
}

describe("POST /issues", () => {
  it("creates an issue with defaults and the injected clock and IDs", async () => {
    const { app } = setup();
    const response = await postIssue(
      app,
      "token-alice",
      { title: "Checkout retries create duplicate charges" },
      "create-1",
    );

    expect(response.status).toBe(201);
    expect(response.headers["idempotent-replayed"]).toBeUndefined();
    expect(response.body.issue).toEqual({
      id: "issue-001",
      title: "Checkout retries create duplicate charges",
      description: "",
      status: "open",
      priority: "medium",
      ownerId: "alice",
      teamId: "core",
      version: 1,
      createdAt: START,
      updatedAt: START,
    });
  });

  it("accepts explicit description, priority, and team", async () => {
    const { app } = setup();
    const response = await postIssue(
      app,
      "token-alice",
      {
        title: "Slow dashboard",
        description: "Loads for 30 seconds",
        priority: "high",
        teamId: "core",
      },
      "create-2",
    );

    expect(response.status).toBe(201);
    expect(response.body.issue).toMatchObject({
      description: "Loads for 30 seconds",
      priority: "high",
      teamId: "core",
      status: "open",
    });
  });

  it("rejects missing, malformed, and unknown tokens", async () => {
    const { app } = setup();

    const anonymous = await request(app)
      .post("/issues")
      .set("Idempotency-Key", "k")
      .send({ title: "x" });
    expect(anonymous.status).toBe(401);
    expect(anonymous.body).toEqual({ error: "unauthorized" });

    const unknown = await request(app)
      .post("/issues")
      .set("Authorization", auth("token-nobody"))
      .set("Idempotency-Key", "k")
      .send({ title: "x" });
    expect(unknown.status).toBe(401);

    const wrongScheme = await request(app)
      .get("/issues")
      .set("Authorization", "Basic abc");
    expect(wrongScheme.status).toBe(401);
  });

  it("requires an idempotency key of at most 64 characters", async () => {
    const { app } = setup();

    const missing = await request(app)
      .post("/issues")
      .set("Authorization", auth("token-alice"))
      .send({ title: "x" });
    expect(missing.status).toBe(400);
    expect(missing.body).toEqual({ error: "idempotency_key_required" });

    const tooLong = await postIssue(
      app,
      "token-alice",
      { title: "x" },
      "k".repeat(65),
    );
    expect(tooLong.status).toBe(400);
    expect(tooLong.body).toEqual({ error: "invalid_idempotency_key" });
  });

  it("replays the original response for the same key and body", async () => {
    const { app, advance } = setup();
    const first = await postIssue(
      app,
      "token-alice",
      { title: "Replay me", priority: "high" },
      "replay-1",
    );
    expect(first.status).toBe(201);

    advance(5_000);
    const replay = await postIssue(
      app,
      "token-alice",
      { priority: "high", title: "Replay me" },
      "replay-1",
    );

    expect(replay.status).toBe(201);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    expect(replay.body.issue).toEqual(first.body.issue);

    const list = await request(app)
      .get("/issues")
      .set("Authorization", auth("token-alice"));
    expect(list.body.issues).toHaveLength(1);
  });

  it("rejects the same key with a different body and creates nothing", async () => {
    const { app } = setup();
    await createIssue(app, "token-alice", "conflict-1", { title: "First" });

    const conflict = await postIssue(
      app,
      "token-alice",
      { title: "Second" },
      "conflict-1",
    );
    expect(conflict.status).toBe(409);
    expect(conflict.body).toEqual({ error: "idempotency_conflict" });

    const list = await request(app)
      .get("/issues")
      .set("Authorization", auth("token-alice"));
    expect(list.body.issues).toHaveLength(1);
  });

  it("scopes idempotency keys to the authenticated user", async () => {
    const { app } = setup();
    const alice = await postIssue(
      app,
      "token-alice",
      { title: "Same body" },
      "shared-key",
    );
    const bob = await postIssue(app, "token-bob", { title: "Same body" }, "shared-key");

    expect(alice.status).toBe(201);
    expect(bob.status).toBe(201);
    expect(bob.headers["idempotent-replayed"]).toBeUndefined();
    expect(bob.body.issue.id).not.toBe(alice.body.issue.id);
  });

  it("validates creation bodies and does not consume a key on failure", async () => {
    const { app } = setup();
    const invalidBodies: Array<[string, unknown]> = [
      ["missing title", { description: "no title" }],
      ["blank title", { title: "   " }],
      ["long title", { title: "x".repeat(121) }],
      ["unknown priority", { title: "x", priority: "urgent" }],
      ["status on create", { title: "x", status: "open" }],
      ["non-string team", { title: "x", teamId: 42 }],
      ["unknown field", { title: "x", labels: ["a"] }],
    ];

    for (const [label, body] of invalidBodies) {
      const response = await postIssue(app, "token-alice", body as Record<string, unknown>, "v");
      expect(response.status, label).toBe(422);
      expect(response.body.error, label).toBe("validation_error");
      expect(response.body.details.length, label).toBeGreaterThan(0);
    }

    const arrayBody = await postIssue(
      app,
      "token-alice",
      [] as unknown as Record<string, unknown>,
      "v",
    );
    expect(arrayBody.status).toBe(400);
    expect(arrayBody.body).toEqual({ error: "invalid_body" });

    const malformed = await request(app)
      .post("/issues")
      .set("Authorization", auth("token-alice"))
      .set("Idempotency-Key", "v")
      .set("Content-Type", "application/json")
      .send('{"title":');
    expect(malformed.status).toBe(400);
    expect(malformed.body).toEqual({ error: "invalid_json" });

    const recovered = await postIssue(app, "token-alice", { title: "Valid" }, "v");
    expect(recovered.status).toBe(201);
  });

  it("forbids creating an issue for another team", async () => {
    const { app } = setup();
    const forbidden = await postIssue(
      app,
      "token-alice",
      { title: "Not mine", teamId: "ops" },
      "team-1",
    );
    expect(forbidden.status).toBe(403);
    expect(forbidden.body).toEqual({ error: "forbidden" });

    const ownTeam = await postIssue(
      app,
      "token-alice",
      { title: "Mine", teamId: "core" },
      "team-2",
    );
    expect(ownTeam.status).toBe(201);
  });
});

describe("GET /issues/:id", () => {
  it("allows the owner and teammates and hides the issue from other teams", async () => {
    const { app } = setup();
    const issue = await createIssue(app, "token-alice", "get-1");

    const owner = await request(app)
      .get(`/issues/${issue.id}`)
      .set("Authorization", auth("token-alice"));
    expect(owner.status).toBe(200);
    expect(owner.body.issue.id).toBe(issue.id);

    const teammate = await request(app)
      .get(`/issues/${issue.id}`)
      .set("Authorization", auth("token-bob"));
    expect(teammate.status).toBe(200);

    const outsider = await request(app)
      .get(`/issues/${issue.id}`)
      .set("Authorization", auth("token-carol"));
    expect(outsider.status).toBe(403);
    expect(outsider.body).toEqual({ error: "forbidden" });

    const unknown = await request(app)
      .get("/issues/issue-999")
      .set("Authorization", auth("token-alice"));
    expect(unknown.status).toBe(404);
    expect(unknown.body).toEqual({ error: "not_found" });
  });
});

describe("PATCH /issues/:id", () => {
  it("applies a partial update and bumps the version", async () => {
    const { app, advance, now } = setup();
    const issue = await createIssue(app, "token-alice", "patch-1");
    advance(1_000);

    const response = await request(app)
      .patch(`/issues/${issue.id}`)
      .set("Authorization", auth("token-alice"))
      .set("If-Match", '"1"')
      .send({ title: "Updated title", status: "in_progress", priority: "high" });

    expect(response.status).toBe(200);
    expect(response.body.issue).toMatchObject({
      id: issue.id,
      title: "Updated title",
      status: "in_progress",
      priority: "high",
      description: "",
      ownerId: "alice",
      version: 2,
      createdAt: START,
      updatedAt: now(),
    });
    expect(now()).toBe(START + 1_000);

    const fetched = await request(app)
      .get(`/issues/${issue.id}`)
      .set("Authorization", auth("token-alice"));
    expect(fetched.body.issue.version).toBe(2);
  });

  it("accepts quoted headers, bare headers, and body versions", async () => {
    const { app } = setup();
    const issue = await createIssue(app, "token-alice", "patch-forms");

    const quoted = await request(app)
      .patch(`/issues/${issue.id}`)
      .set("Authorization", auth("token-alice"))
      .set("If-Match", '"1"')
      .send({ priority: "high" });
    expect(quoted.status).toBe(200);
    expect(quoted.body.issue.version).toBe(2);

    const bare = await request(app)
      .patch(`/issues/${issue.id}`)
      .set("Authorization", auth("token-alice"))
      .set("If-Match", "2")
      .send({ priority: "low" });
    expect(bare.status).toBe(200);
    expect(bare.body.issue.version).toBe(3);

    const inBody = await patchIssue(app, "token-alice", issue.id, {
      status: "closed",
      version: 3,
    });
    expect(inBody.status).toBe(200);
    expect(inBody.body.issue.version).toBe(4);
  });

  it("rejects a stale version with 412 and the current version", async () => {
    const { app } = setup();
    const issue = await createIssue(app, "token-alice", "stale-1");

    const first = await patchIssue(app, "token-alice", issue.id, {
      title: "First edit",
      version: 1,
    });
    expect(first.status).toBe(200);

    const stale = await request(app)
      .patch(`/issues/${issue.id}`)
      .set("Authorization", auth("token-alice"))
      .set("If-Match", "1")
      .send({ title: "Lost update" });
    expect(stale.status).toBe(412);
    expect(stale.body).toEqual({ error: "version_mismatch", currentVersion: 2 });

    const fetched = await request(app)
      .get(`/issues/${issue.id}`)
      .set("Authorization", auth("token-alice"));
    expect(fetched.body.issue.title).toBe("First edit");
  });

  it("rejects a header and body version that disagree", async () => {
    const { app } = setup();
    const issue = await createIssue(app, "token-alice", "conflict-version");

    const response = await request(app)
      .patch(`/issues/${issue.id}`)
      .set("Authorization", auth("token-alice"))
      .set("If-Match", "1")
      .send({ title: "x", version: 2 });

    expect(response.status).toBe(409);
    expect(response.body).toEqual({ error: "version_conflict" });
  });

  it("requires a precondition and rejects malformed versions", async () => {
    const { app } = setup();
    const issue = await createIssue(app, "token-alice", "precondition");

    const missing = await patchIssue(app, "token-alice", issue.id, { title: "x" });
    expect(missing.status).toBe(428);
    expect(missing.body).toEqual({ error: "precondition_required" });

    for (const value of ["*", 'W/"1"', '"0"', "1.5", "abc"]) {
      const malformed = await request(app)
        .patch(`/issues/${issue.id}`)
        .set("Authorization", auth("token-alice"))
        .set("If-Match", value)
        .send({ title: "x" });
      expect(malformed.status, value).toBe(400);
      expect(malformed.body, value).toEqual({ error: "invalid_version" });
    }

    const badBodyVersion = await patchIssue(app, "token-alice", issue.id, {
      title: "x",
      version: 0,
    });
    expect(badBodyVersion.status).toBe(400);
  });

  it("enforces authorization before updating", async () => {
    const { app } = setup();
    const issue = await createIssue(app, "token-alice", "patch-authz");

    const outsider = await request(app)
      .patch(`/issues/${issue.id}`)
      .set("Authorization", auth("token-carol"))
      .set("If-Match", "1")
      .send({ title: "Hijacked" });
    expect(outsider.status).toBe(403);

    const fetched = await request(app)
      .get(`/issues/${issue.id}`)
      .set("Authorization", auth("token-alice"));
    expect(fetched.body.issue.version).toBe(1);
    expect(fetched.body.issue.title).toBe("An issue");

    const teammate = await request(app)
      .patch(`/issues/${issue.id}`)
      .set("Authorization", auth("token-bob"))
      .set("If-Match", "1")
      .send({ description: "Triaged by a teammate" });
    expect(teammate.status).toBe(200);
    expect(teammate.body.issue.version).toBe(2);

    const unknown = await request(app)
      .patch("/issues/issue-999")
      .set("Authorization", auth("token-alice"))
      .set("If-Match", "1")
      .send({ title: "x" });
    expect(unknown.status).toBe(404);
  });

  it("treats a closed issue as terminal", async () => {
    const { app } = setup();
    const issue = await createIssue(app, "token-alice", "closed-1");

    const closed = await patchIssue(app, "token-alice", issue.id, {
      status: "closed",
      version: 1,
    });
    expect(closed.status).toBe(200);
    expect(closed.body.issue.version).toBe(2);

    const reopen = await patchIssue(app, "token-alice", issue.id, {
      status: "open",
      version: 2,
    });
    expect(reopen.status).toBe(409);
    expect(reopen.body).toEqual({ error: "issue_closed" });

    const staleReopen = await patchIssue(app, "token-alice", issue.id, {
      title: "x",
      version: 1,
    });
    expect(staleReopen.status).toBe(409);
  });

  it("validates patch fields", async () => {
    const { app } = setup();
    const issue = await createIssue(app, "token-alice", "patch-validation");

    const empty = await patchIssue(app, "token-alice", issue.id, { version: 1 });
    expect(empty.status).toBe(422);
    expect(empty.body.error).toBe("validation_error");

    const cases: Array<[string, Record<string, unknown>]> = [
      ["immutable owner", { version: 1, ownerId: "bob" }],
      ["immutable team", { version: 1, teamId: "ops" }],
      ["bad status", { version: 1, status: "done" }],
      ["blank title", { version: 1, title: "   " }],
      ["non-string description", { version: 1, description: 5 }],
    ];

    for (const [label, body] of cases) {
      const response = await patchIssue(app, "token-alice", issue.id, body);
      expect(response.status, label).toBe(422);
      expect(response.body.details.length, label).toBeGreaterThan(0);
    }
  });
});

describe("GET /issues pagination", () => {
  it("pages with a stable cursor and no duplicates", async () => {
    const { app, advance } = setup();
    for (let index = 1; index <= 5; index += 1) {
      await createIssue(app, "token-alice", `page-${index}`, {
        title: `Issue ${index}`,
      });
      advance(1_000);
    }

    const first = await request(app)
      .get("/issues?limit=2")
      .set("Authorization", auth("token-alice"));
    expect(first.status).toBe(200);
    expect(first.body.issues.map((issue: { id: string }) => issue.id)).toEqual([
      "issue-001",
      "issue-002",
    ]);
    expect(typeof first.body.nextCursor).toBe("string");

    const second = await request(app)
      .get(`/issues?limit=2&cursor=${first.body.nextCursor}`)
      .set("Authorization", auth("token-alice"));
    expect(second.body.issues.map((issue: { id: string }) => issue.id)).toEqual([
      "issue-003",
      "issue-004",
    ]);

    const third = await request(app)
      .get(`/issues?limit=2&cursor=${second.body.nextCursor}`)
      .set("Authorization", auth("token-alice"));
    expect(third.body.issues.map((issue: { id: string }) => issue.id)).toEqual([
      "issue-005",
    ]);
    expect(third.body.nextCursor).toBeNull();

    const defaultLimit = await request(app)
      .get("/issues")
      .set("Authorization", auth("token-alice"));
    expect(defaultLimit.body.issues).toHaveLength(5);
    expect(defaultLimit.body.nextCursor).toBeNull();
  });

  it("returns a new issue at the end without repeating earlier pages", async () => {
    const { app, advance } = setup();
    await createIssue(app, "token-alice", "stable-1", { title: "One" });
    advance(1_000);
    await createIssue(app, "token-alice", "stable-2", { title: "Two" });
    advance(1_000);
    await createIssue(app, "token-alice", "stable-3", { title: "Three" });

    const first = await request(app)
      .get("/issues?limit=2")
      .set("Authorization", auth("token-alice"));
    expect(first.body.issues.map((issue: { id: string }) => issue.id)).toEqual([
      "issue-001",
      "issue-002",
    ]);

    advance(1_000);
    await createIssue(app, "token-alice", "stable-4", { title: "Four" });

    const second = await request(app)
      .get(`/issues?limit=2&cursor=${first.body.nextCursor}`)
      .set("Authorization", auth("token-alice"));
    expect(second.body.issues.map((issue: { id: string }) => issue.id)).toEqual([
      "issue-003",
      "issue-004",
    ]);
    expect(second.body.nextCursor).toBeNull();
  });

  it("rejects invalid limit and cursor values", async () => {
    const { app } = setup();
    await createIssue(app, "token-alice", "query-1");

    for (const query of ["limit=0", "limit=51", "limit=abc", "limit=2.5"]) {
      const response = await request(app)
        .get(`/issues?${query}`)
        .set("Authorization", auth("token-alice"));
      expect(response.status, query).toBe(400);
      expect(response.body, query).toEqual({ error: "invalid_limit" });
    }

    for (const cursor of ["garbage", "!!!", "e30"]) {
      const response = await request(app)
        .get(`/issues?cursor=${cursor}`)
        .set("Authorization", auth("token-alice"));
      expect(response.status, cursor).toBe(400);
      expect(response.body, cursor).toEqual({ error: "invalid_cursor" });
    }
  });

  it("only pages through issues the caller can read", async () => {
    const { app } = setup();
    await createIssue(app, "token-alice", "vis-a1", { title: "Alice one" });
    await createIssue(app, "token-alice", "vis-a2", { title: "Alice two" });
    await createIssue(app, "token-carol", "vis-c1", { title: "Carol one" });
    await createIssue(app, "token-carol", "vis-c2", { title: "Carol two" });

    const alice = await request(app)
      .get("/issues")
      .set("Authorization", auth("token-alice"));
    expect(alice.body.issues.map((issue: { id: string }) => issue.id)).toEqual([
      "issue-001",
      "issue-002",
    ]);

    const bob = await request(app)
      .get("/issues")
      .set("Authorization", auth("token-bob"));
    expect(bob.body.issues.map((issue: { id: string }) => issue.id)).toEqual([
      "issue-001",
      "issue-002",
    ]);

    const carol = await request(app)
      .get("/issues")
      .set("Authorization", auth("token-carol"));
    expect(carol.body.issues.map((issue: { id: string }) => issue.id)).toEqual([
      "issue-003",
      "issue-004",
    ]);
  });
});

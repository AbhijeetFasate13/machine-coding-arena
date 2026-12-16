import { describe, expect, it } from "vitest";
import {
  ModerationError,
  ModerationService,
  type Comment,
  type SubmitInput,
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

function createIds() {
  let next = 0;
  return () => `c-${++next}`;
}

function createService(options: { maxContentLength?: number } = {}) {
  const clock = createClock();
  const service = new ModerationService({
    now: clock.now,
    nextId: createIds(),
    ...options,
  });
  return { service, clock };
}

describe("CommentModeration — submission", () => {
  it("creates a pending comment with trimmed content and injected metadata", () => {
    const { service } = createService();

    const comment = service.submitComment({
      authorId: "user-1",
      content: "  Hello world  ",
    });

    expect(comment).toEqual({
      id: "c-1",
      authorId: "user-1",
      content: "Hello world",
      state: "pending",
      createdAt: 0,
      updatedAt: 0,
    });
    expect(service.getComment("c-1")).toEqual(comment);
  });

  it("rejects whitespace-only content", () => {
    const { service } = createService();

    expect(() =>
      service.submitComment({ authorId: "user-1", content: "   \n\t  " }),
    ).toThrow(new RangeError("content must not be empty"));
  });

  it("rejects control characters but allows newline and tab", () => {
    const { service } = createService();

    expect(() =>
      service.submitComment({ authorId: "user-1", content: "bad\u0000" }),
    ).toThrow(new RangeError("content must not contain control characters"));
    expect(() =>
      service.submitComment({ authorId: "user-1", content: "bell\u0007" }),
    ).toThrow(new RangeError("content must not contain control characters"));
    expect(() =>
      service.submitComment({ authorId: "user-1", content: "line\r\nbreak" }),
    ).toThrow(new RangeError("content must not contain control characters"));

    const allowed = service.submitComment({
      authorId: "user-1",
      content: "line one\nline two\tend",
    });
    expect(allowed.content).toBe("line one\nline two\tend");
  });

  it("measures the length limit after trimming", () => {
    const { service } = createService({ maxContentLength: 5 });

    expect(
      service.submitComment({ authorId: "user-1", content: " 12345 " }).content,
    ).toBe("12345");
    expect(() =>
      service.submitComment({ authorId: "user-1", content: "123456" }),
    ).toThrow(new RangeError("content must not exceed 5 characters"));
  });

  it("validates authorId and content types", () => {
    const { service } = createService();

    expect(() => service.submitComment({ authorId: "", content: "hi" })).toThrow(
      new TypeError("authorId must be a non-empty string"),
    );
    expect(() => service.submitComment({ authorId: "   ", content: "hi" })).toThrow(
      TypeError,
    );
    expect(() =>
      service.submitComment({ authorId: "user-1", content: 42 as unknown as string }),
    ).toThrow(new TypeError("content must be a string"));
  });

  it("rejects an invalid maxContentLength", () => {
    expect(() => new ModerationService({ maxContentLength: 0 })).toThrow(RangeError);
    expect(() => new ModerationService({ maxContentLength: 1.5 })).toThrow(RangeError);
  });
});

describe("CommentModeration — decisions", () => {
  it("advances updatedAt on approve and reject while leaving createdAt alone", async () => {
    const { service, clock } = createService();
    const approved = service.submitComment({ authorId: "user-1", content: "a" });
    const rejected = service.submitComment({ authorId: "user-1", content: "b" });

    clock.advance(50);
    expect(await service.approve(approved.id)).toEqual({
      ...approved,
      state: "approved",
      updatedAt: 50,
    });

    clock.advance(25);
    expect(await service.reject(rejected.id)).toMatchObject({
      id: rejected.id,
      content: "b",
      state: "rejected",
      createdAt: 0,
      updatedAt: 75,
    });
    expect(service.getComment(approved.id)?.createdAt).toBe(0);
  });

  it("treats repeated approval as idempotent", async () => {
    const { service, clock } = createService();
    const created = service.submitComment({ authorId: "user-1", content: "hello" });

    clock.advance(10);
    const first = await service.approve(created.id);
    clock.advance(10);
    const second = await service.approve(created.id);

    expect(second).toEqual(first);
    expect(service.getComment(created.id)?.updatedAt).toBe(10);
  });

  it("refuses to flip a decided comment to the other state", async () => {
    const { service } = createService();
    const approved = service.submitComment({ authorId: "user-1", content: "a" });
    const rejected = service.submitComment({ authorId: "user-1", content: "b" });
    await service.approve(approved.id);
    await service.reject(rejected.id);

    await expect(service.reject(approved.id)).rejects.toMatchObject({
      code: "INVALID_TRANSITION",
      message: "cannot transition comment from approved to rejected",
    });
    await expect(service.approve(rejected.id)).rejects.toMatchObject({
      code: "INVALID_TRANSITION",
      message: "cannot transition comment from rejected to approved",
    });

    expect(service.getComment(approved.id)?.state).toBe("approved");
    expect(service.getComment(rejected.id)?.state).toBe("rejected");
  });

  it("reports unknown ids as NOT_FOUND", async () => {
    const { service } = createService();

    expect(service.getComment("missing")).toBeUndefined();
    await expect(service.approve("missing")).rejects.toBeInstanceOf(ModerationError);
    await expect(service.approve("missing")).rejects.toMatchObject({
      code: "NOT_FOUND",
      message: "comment not found: missing",
    });
  });
});

describe("CommentModeration — listing", () => {
  it("lists oldest first and keeps submission order for equal timestamps", async () => {
    const { service, clock } = createService();
    const first = service.submitComment({ authorId: "user-1", content: "a" });
    const second = service.submitComment({ authorId: "user-1", content: "b" });

    clock.advance(10);
    const third = service.submitComment({ authorId: "user-1", content: "c" });

    expect(service.listByState("pending").map((comment) => comment.id)).toEqual([
      first.id,
      second.id,
      third.id,
    ]);

    clock.advance(10);
    await service.approve(third.id);
    await service.approve(first.id);

    expect(service.listByState("approved").map((comment) => comment.id)).toEqual([
      first.id,
      third.id,
    ]);
    expect(service.listByState("pending").map((comment) => comment.id)).toEqual([
      second.id,
    ]);
  });

  it("returns copies that callers cannot use to mutate the store", () => {
    const { service } = createService();
    const created = service.submitComment({ authorId: "user-1", content: "hello" });

    const fetched = service.getComment(created.id);
    expect(fetched).toBeDefined();
    if (!fetched) return;
    fetched.state = "approved";
    fetched.content = "tampered";

    expect(service.getComment(created.id)).toEqual(created);

    const listed = service.listByState("pending");
    listed[0].state = "rejected";
    expect(service.getComment(created.id)?.state).toBe("pending");
  });
});

describe("CommentModeration — batches", () => {
  it("isolates invalid entries instead of aborting the batch", () => {
    const { service } = createService();

    const result = service.submitBatch([
      { authorId: "user-1", content: "first" },
      { authorId: "user-1", content: "   " },
      { authorId: "", content: "no author" },
      { authorId: "user-1", content: "second" },
    ]);

    expect(result.accepted.map((comment) => comment.content)).toEqual([
      "first",
      "second",
    ]);
    expect(result.errors).toEqual([
      { index: 1, message: "content must not be empty" },
      { index: 2, message: "authorId must be a non-empty string" },
    ]);
    expect(service.listByState("pending")).toHaveLength(2);
  });

  it("records malformed batch entries without aborting", () => {
    const { service } = createService();
    const inputs = [
      null,
      { authorId: "user-1", content: "ok" },
      7,
    ] as unknown as SubmitInput[];

    const result = service.submitBatch(inputs);

    expect(result.accepted.map((comment) => comment.content)).toEqual(["ok"]);
    expect(result.errors.map((error) => error.index)).toEqual([0, 2]);
  });

  it("returns an empty result for an empty batch", () => {
    const { service } = createService();

    expect(service.submitBatch([])).toEqual({ accepted: [], errors: [] });
  });

  it("rejects a non-array batch argument", () => {
    const { service } = createService();

    expect(() =>
      service.submitBatch(null as unknown as SubmitInput[]),
    ).toThrow(new TypeError("inputs must be an array"));
  });
});

describe("CommentModeration — concurrency", () => {
  it("resolves a concurrent approve/reject race with exactly one decision", async () => {
    const { service } = createService();
    const created = service.submitComment({ authorId: "user-1", content: "race" });

    const settled = await Promise.allSettled([
      service.approve(created.id),
      service.reject(created.id),
    ]);

    const fulfilled = settled.filter(
      (entry): entry is PromiseFulfilledResult<Comment> => entry.status === "fulfilled",
    );
    const rejected = settled.filter(
      (entry): entry is PromiseRejectedResult => entry.status === "rejected",
    );

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(ModerationError);
    expect((rejected[0].reason as ModerationError).code).toBe("INVALID_TRANSITION");

    const winner = fulfilled[0].value;
    expect(service.getComment(created.id)?.state).toBe(winner.state);
  });

  it("does not double-bump updatedAt when approvals race", async () => {
    const { service, clock } = createService();
    const created = service.submitComment({ authorId: "user-1", content: "race" });

    clock.advance(25);
    const results = await Promise.all([
      service.approve(created.id),
      service.approve(created.id),
      service.approve(created.id),
    ]);

    expect(results.every((comment) => comment.state === "approved")).toBe(true);
    expect(service.getComment(created.id)?.updatedAt).toBe(25);
  });
});



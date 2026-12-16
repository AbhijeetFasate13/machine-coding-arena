import { describe, expect, it } from "vitest";
import {
  CommentError,
  CommentService,
  MAX_COMMENT_LENGTH,
} from "../src/index.js";

function setup() {
  let time = 0;
  let nextId = 0;
  const service = new CommentService({
    now: () => time,
    id: () => `c-${++nextId}`,
  });
  return {
    service,
    advance(ms: number) {
      time += ms;
    },
  };
}

function captureError(fn: () => unknown): CommentError {
  try {
    fn();
  } catch (error) {
    if (error instanceof CommentError) return error;
    throw error;
  }
  throw new Error("Expected a CommentError to be thrown");
}

describe("CommentService — creation and validation", () => {
  it("creates a top-level comment with the injected clock and id", () => {
    const { service, advance } = setup();
    advance(100);

    const comment = service.addComment({
      postId: "post-1",
      authorId: "alice",
      content: "  First!  ",
    });

    expect(comment).toEqual({
      id: "c-1",
      postId: "post-1",
      parentId: null,
      authorId: "alice",
      content: "First!",
      createdAt: 100,
      editedAt: null,
      deletedAt: null,
    });
  });

  it("trims content and enforces the length boundary", () => {
    const { service } = setup();
    const atLimit = "a".repeat(MAX_COMMENT_LENGTH);

    const accepted = service.addComment({
      postId: "post-1",
      authorId: "alice",
      content: `  ${atLimit}  `,
    });
    expect(accepted.content).toHaveLength(MAX_COMMENT_LENGTH);

    expect(
      captureError(() =>
        service.addComment({
          postId: "post-1",
          authorId: "alice",
          content: "a".repeat(MAX_COMMENT_LENGTH + 1),
        }),
      ).code,
    ).toBe("INVALID_CONTENT");

    expect(
      captureError(() =>
        service.addComment({
          postId: "post-1",
          authorId: "alice",
          content: "   ",
        }),
      ).code,
    ).toBe("INVALID_CONTENT");
  });

  it("rejects empty post and author ids", () => {
    const { service } = setup();

    expect(
      captureError(() =>
        service.addComment({ postId: "", authorId: "alice", content: "hello" }),
      ).code,
    ).toBe("INVALID_INPUT");

    expect(
      captureError(() =>
        service.addComment({ postId: "post-1", authorId: "  ", content: "hello" }),
      ).code,
    ).toBe("INVALID_INPUT");
  });

  it("nests replies under comments on the same post", () => {
    const { service, advance } = setup();
    const root = service.addComment({
      postId: "post-1",
      authorId: "alice",
      content: "root",
    });

    advance(10);
    const reply = service.addComment({
      postId: "post-1",
      authorId: "bob",
      content: "reply",
      parentId: root.id,
    });

    advance(10);
    const nested = service.addComment({
      postId: "post-1",
      authorId: "carol",
      content: "nested",
      parentId: reply.id,
    });

    expect(reply.parentId).toBe(root.id);
    expect(reply.createdAt).toBe(10);
    expect(nested.parentId).toBe(reply.id);
    expect(nested.createdAt).toBe(20);
  });

  it("rejects cross-post, unknown, and deleted parents", () => {
    const { service } = setup();
    const otherPost = service.addComment({
      postId: "post-2",
      authorId: "alice",
      content: "elsewhere",
    });

    expect(
      captureError(() =>
        service.addComment({
          postId: "post-1",
          authorId: "alice",
          content: "wrong post",
          parentId: otherPost.id,
        }),
      ).code,
    ).toBe("INVALID_PARENT");

    expect(
      captureError(() =>
        service.addComment({
          postId: "post-1",
          authorId: "alice",
          content: "missing parent",
          parentId: "does-not-exist",
        }),
      ).code,
    ).toBe("INVALID_PARENT");

    const root = service.addComment({
      postId: "post-1",
      authorId: "alice",
      content: "root",
    });
    service.addComment({
      postId: "post-1",
      authorId: "bob",
      content: "reply",
      parentId: root.id,
    });
    service.deleteComment(root.id, "alice");

    expect(
      captureError(() =>
        service.addComment({
          postId: "post-1",
          authorId: "carol",
          content: "late reply",
          parentId: root.id,
        }),
      ).code,
    ).toBe("INVALID_PARENT");
  });
});

describe("CommentService — listing and threads", () => {
  it("lists a post oldest first and paginates with a stable cursor", () => {
    const { service } = setup();
    for (let index = 1; index <= 5; index += 1) {
      service.addComment({
        postId: "post-1",
        authorId: "alice",
        content: `comment-${index}`,
      });
    }

    const first = service.listByPost("post-1", { limit: 2 });
    expect(first.comments.map((comment) => comment.content)).toEqual([
      "comment-1",
      "comment-2",
    ]);
    expect(first.nextCursor).not.toBeNull();

    const second = service.listByPost("post-1", {
      limit: 2,
      cursor: first.nextCursor,
    });
    expect(second.comments.map((comment) => comment.content)).toEqual([
      "comment-3",
      "comment-4",
    ]);

    const third = service.listByPost("post-1", {
      limit: 2,
      cursor: second.nextCursor,
    });
    expect(third.comments.map((comment) => comment.content)).toEqual([
      "comment-5",
    ]);
    expect(third.nextCursor).toBeNull();

    const seen = [
      ...first.comments,
      ...second.comments,
      ...third.comments,
    ].map((comment) => comment.id);
    expect(seen).toEqual(["c-1", "c-2", "c-3", "c-4", "c-5"]);
  });

  it("keeps each post's listing independent", () => {
    const { service } = setup();
    service.addComment({ postId: "post-1", authorId: "alice", content: "a" });
    service.addComment({ postId: "post-1", authorId: "alice", content: "b" });
    service.addComment({ postId: "post-2", authorId: "bob", content: "c" });

    expect(
      service.listByPost("post-1").comments.map((comment) => comment.content),
    ).toEqual(["a", "b"]);
    expect(
      service.listByPost("post-2").comments.map((comment) => comment.content),
    ).toEqual(["c"]);
    expect(service.listByPost("post-3")).toEqual({
      comments: [],
      nextCursor: null,
    });
  });

  it("validates pagination limits and cursors", () => {
    const { service } = setup();
    service.addComment({ postId: "post-1", authorId: "alice", content: "a" });
    service.addComment({ postId: "post-1", authorId: "alice", content: "b" });
    service.addComment({ postId: "post-1", authorId: "alice", content: "c" });

    expect(() => service.listByPost("post-1", { limit: 0 })).toThrow(RangeError);
    expect(() => service.listByPost("post-1", { limit: 101 })).toThrow(
      RangeError,
    );
    expect(() => service.listByPost("post-1", { limit: 1.5 })).toThrow(
      RangeError,
    );

    expect(
      captureError(() => service.listByPost("post-1", { cursor: "not-a-cursor" }))
        .code,
    ).toBe("INVALID_CURSOR");

    const page = service.listByPost("post-1", { limit: 2 });
    service.deleteComment("c-3", "alice");
    expect(
      service.listByPost("post-1", { cursor: page.nextCursor }),
    ).toEqual({ comments: [], nextCursor: null });
  });

  it("returns a depth-first thread in insertion order", () => {
    const { service } = setup();
    const root = service.addComment({
      postId: "post-1",
      authorId: "alice",
      content: "root",
    });
    const a = service.addComment({
      postId: "post-1",
      authorId: "alice",
      content: "a",
      parentId: root.id,
    });
    const b = service.addComment({
      postId: "post-1",
      authorId: "alice",
      content: "b",
      parentId: root.id,
    });
    const a1 = service.addComment({
      postId: "post-1",
      authorId: "alice",
      content: "a-1",
      parentId: a.id,
    });
    const a2 = service.addComment({
      postId: "post-1",
      authorId: "alice",
      content: "a-2",
      parentId: a.id,
    });

    expect(service.getThread(root.id).map((comment) => comment.content)).toEqual(
      ["root", "a", "a-1", "a-2", "b"],
    );
    expect(service.getThread(a.id).map((comment) => comment.content)).toEqual([
      "a",
      "a-1",
      "a-2",
    ]);
    expect(service.getThread(b.id).map((comment) => comment.content)).toEqual([
      "b",
    ]);
    expect(a1.parentId).toBe(a.id);
    expect(a2.parentId).toBe(a.id);

    expect(captureError(() => service.getThread("missing")).code).toBe(
      "NOT_FOUND",
    );
  });
});

describe("CommentService — editing and deleting", () => {
  it("soft-deletes a comment that has replies and keeps a tombstone", () => {
    const { service, advance } = setup();
    const root = service.addComment({
      postId: "post-1",
      authorId: "alice",
      content: "root",
    });
    const reply = service.addComment({
      postId: "post-1",
      authorId: "bob",
      content: "reply",
      parentId: root.id,
    });

    advance(50);
    expect(service.deleteComment(root.id, "alice")).toEqual({
      id: root.id,
      mode: "tombstoned",
    });

    const tombstone = service.getComment(root.id);
    expect(tombstone).toMatchObject({
      id: root.id,
      content: "",
      deletedAt: 50,
    });
    expect(service.getComment(reply.id)).toMatchObject({
      content: "reply",
      deletedAt: null,
    });
    expect(
      service.listByPost("post-1").comments.map((comment) => comment.id),
    ).toEqual([root.id, reply.id]);
    expect(service.getThread(root.id).map((comment) => comment.id)).toEqual([
      root.id,
      reply.id,
    ]);
  });

  it("hard-deletes a comment with no replies", () => {
    const { service } = setup();
    const root = service.addComment({
      postId: "post-1",
      authorId: "alice",
      content: "root",
    });
    const reply = service.addComment({
      postId: "post-1",
      authorId: "bob",
      content: "reply",
      parentId: root.id,
    });

    expect(service.deleteComment(reply.id, "bob")).toEqual({
      id: reply.id,
      mode: "removed",
    });
    expect(service.getComment(reply.id)).toBeUndefined();
    expect(service.getThread(root.id).map((comment) => comment.id)).toEqual([
      root.id,
    ]);

    expect(service.deleteComment(root.id, "alice")).toEqual({
      id: root.id,
      mode: "removed",
    });
    expect(service.listByPost("post-1")).toEqual({
      comments: [],
      nextCursor: null,
    });
  });

  it("enforces author ownership for edits and deletes", () => {
    const { service, advance } = setup();
    const comment = service.addComment({
      postId: "post-1",
      authorId: "alice",
      content: "original",
    });

    expect(
      captureError(() => service.editComment(comment.id, "bob", "hacked")).code,
    ).toBe("FORBIDDEN");
    expect(
      captureError(() => service.deleteComment(comment.id, "bob")).code,
    ).toBe("FORBIDDEN");

    advance(20);
    const edited = service.editComment(comment.id, "alice", "  updated  ");
    expect(edited.content).toBe("updated");
    expect(edited.editedAt).toBe(20);
    expect(edited.createdAt).toBe(0);

    advance(10);
    const again = service.editComment(comment.id, "alice", "updated");
    expect(again.editedAt).toBe(30);

    expect(
      captureError(() =>
        service.editComment(comment.id, "alice", "a".repeat(MAX_COMMENT_LENGTH + 1)),
      ).code,
    ).toBe("INVALID_CONTENT");
  });

  it("rejects edits and deletes on deleted comments", () => {
    const { service } = setup();
    const root = service.addComment({
      postId: "post-1",
      authorId: "alice",
      content: "root",
    });
    const reply = service.addComment({
      postId: "post-1",
      authorId: "bob",
      content: "reply",
      parentId: root.id,
    });

    service.deleteComment(root.id, "alice");
    expect(
      captureError(() => service.editComment(root.id, "alice", "nope")).code,
    ).toBe("DELETED");
    expect(
      captureError(() => service.deleteComment(root.id, "alice")).code,
    ).toBe("DELETED");

    service.deleteComment(reply.id, "bob");
    expect(
      captureError(() => service.editComment(reply.id, "bob", "nope")).code,
    ).toBe("NOT_FOUND");
    expect(
      captureError(() => service.deleteComment(reply.id, "bob")).code,
    ).toBe("NOT_FOUND");
    expect(
      captureError(() => service.editComment("missing", "alice", "nope")).code,
    ).toBe("NOT_FOUND");
  });
});

describe("CommentService — snapshots and concurrency", () => {
  it("returns isolated snapshots", () => {
    const { service } = setup();
    const created = service.addComment({
      postId: "post-1",
      authorId: "alice",
      content: "original",
    });

    created.content = "mutated";
    created.parentId = "elsewhere";

    const fetched = service.getComment(created.id);
    expect(fetched).toMatchObject({
      content: "original",
      parentId: null,
    });

    const page = service.listByPost("post-1");
    page.comments[0].content = "mutated again";
    page.comments.length = 0;

    const again = service.listByPost("post-1");
    expect(again.comments).toHaveLength(1);
    expect(again.comments[0].content).toBe("original");
  });

  it("serializes concurrent additions without losing order", async () => {
    const { service } = setup();

    const created = await Promise.all(
      Array.from({ length: 40 }, async (_value, index) => {
        await Promise.resolve();
        return service.addComment({
          postId: "post-1",
          authorId: "alice",
          content: `comment-${index}`,
        });
      }),
    );

    expect(new Set(created.map((comment) => comment.id)).size).toBe(40);
    expect(
      service.listByPost("post-1", { limit: 100 }).comments.map(
        (comment) => comment.id,
      ),
    ).toEqual(created.map((comment) => comment.id));
  });
});

import { randomUUID } from "node:crypto";

export const MAX_COMMENT_LENGTH = 2000;

export interface Comment {
  id: string;
  postId: string;
  parentId: string | null;
  authorId: string;
  content: string;
  createdAt: number;
  editedAt: number | null;
  deletedAt: number | null;
}

export interface AddCommentInput {
  postId: string;
  authorId: string;
  content: string;
  parentId?: string | null;
}

export interface ListOptions {
  limit?: number;
  cursor?: string | null;
}

export interface CommentPage {
  comments: Comment[];
  nextCursor: string | null;
}

export interface DeleteResult {
  id: string;
  mode: "removed" | "tombstoned";
}

export type CommentErrorCode =
  | "NOT_FOUND"
  | "FORBIDDEN"
  | "DELETED"
  | "INVALID_PARENT"
  | "INVALID_CONTENT"
  | "INVALID_INPUT"
  | "INVALID_CURSOR";

export class CommentError extends Error {
  readonly code: CommentErrorCode;

  constructor(code: CommentErrorCode, message: string) {
    super(message);
    this.name = "CommentError";
    this.code = code;
  }
}

export interface CommentServiceOptions {
  now?: () => number;
  id?: () => string;
}

interface StoredComment extends Comment {
  seq: number;
}

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;
const CURSOR_PATTERN = /^c:(\d+)$/;

function toPublic(comment: StoredComment): Comment {
  return {
    id: comment.id,
    postId: comment.postId,
    parentId: comment.parentId,
    authorId: comment.authorId,
    content: comment.content,
    createdAt: comment.createdAt,
    editedAt: comment.editedAt,
    deletedAt: comment.deletedAt,
  };
}

function requireId(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new CommentError(
      "INVALID_INPUT",
      `${field} must be a non-empty string`,
    );
  }
  return value;
}

function normalizeContent(value: unknown): string {
  if (typeof value !== "string") {
    throw new CommentError("INVALID_CONTENT", "content must be a string");
  }
  const content = value.trim();
  if (content.length === 0) {
    throw new CommentError("INVALID_CONTENT", "content must not be empty");
  }
  if (content.length > MAX_COMMENT_LENGTH) {
    throw new CommentError(
      "INVALID_CONTENT",
      `content must be at most ${MAX_COMMENT_LENGTH} characters`,
    );
  }
  return content;
}

function requireLimit(value: number | undefined): number {
  if (value === undefined) return DEFAULT_PAGE_SIZE;
  if (!Number.isInteger(value) || value < 1 || value > MAX_PAGE_SIZE) {
    throw new RangeError(
      `limit must be an integer between 1 and ${MAX_PAGE_SIZE}`,
    );
  }
  return value;
}

function parseCursor(value: string | null | undefined): number {
  if (value === undefined || value === null) return 0;
  const match = CURSOR_PATTERN.exec(value);
  if (!match) {
    throw new CommentError("INVALID_CURSOR", "cursor is not valid");
  }
  const seq = Number(match[1]);
  if (!Number.isSafeInteger(seq)) {
    throw new CommentError("INVALID_CURSOR", "cursor is not valid");
  }
  return seq;
}

export class CommentService {
  private readonly now: () => number;
  private readonly id: () => string;
  private readonly comments = new Map<string, StoredComment>();
  private readonly byPost = new Map<string, StoredComment[]>();
  private nextSeq = 1;

  constructor(options: CommentServiceOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.id = options.id ?? (() => randomUUID());
  }

  addComment(input: AddCommentInput): Comment {
    const postId = requireId(input.postId, "postId");
    const authorId = requireId(input.authorId, "authorId");
    const content = normalizeContent(input.content);
    const parentId = input.parentId ?? null;

    if (parentId !== null) {
      const parent = this.comments.get(parentId);
      if (!parent) {
        throw new CommentError("INVALID_PARENT", "parent comment does not exist");
      }
      if (parent.postId !== postId) {
        throw new CommentError(
          "INVALID_PARENT",
          "parent comment belongs to a different post",
        );
      }
      if (parent.deletedAt !== null) {
        throw new CommentError(
          "INVALID_PARENT",
          "cannot reply to a deleted comment",
        );
      }
    }

    const comment: StoredComment = {
      id: this.id(),
      postId,
      parentId,
      authorId,
      content,
      createdAt: this.now(),
      editedAt: null,
      deletedAt: null,
      seq: this.nextSeq,
    };
    this.nextSeq += 1;

    this.comments.set(comment.id, comment);
    const postComments = this.byPost.get(postId);
    if (postComments) {
      postComments.push(comment);
    } else {
      this.byPost.set(postId, [comment]);
    }

    return toPublic(comment);
  }

  getComment(id: string): Comment | undefined {
    const comment = this.comments.get(id);
    return comment ? toPublic(comment) : undefined;
  }

  listByPost(postId: string, options: ListOptions = {}): CommentPage {
    requireId(postId, "postId");
    const limit = requireLimit(options.limit);
    const after = parseCursor(options.cursor);

    const all = this.byPost.get(postId) ?? [];
    const page = all.filter((comment) => comment.seq > after).slice(0, limit);
    const last = page.at(-1);
    const hasMore =
      last !== undefined && all.some((comment) => comment.seq > last.seq);

    return {
      comments: page.map(toPublic),
      nextCursor: hasMore && last ? `c:${last.seq}` : null,
    };
  }

  getThread(commentId: string): Comment[] {
    const root = this.comments.get(commentId);
    if (!root) {
      throw new CommentError("NOT_FOUND", "comment does not exist");
    }

    const children = new Map<string, StoredComment[]>();
    for (const comment of this.comments.values()) {
      if (comment.parentId === null) continue;
      const siblings = children.get(comment.parentId);
      if (siblings) {
        siblings.push(comment);
      } else {
        children.set(comment.parentId, [comment]);
      }
    }

    const thread: Comment[] = [];
    const stack: StoredComment[] = [root];
    while (stack.length > 0) {
      const current = stack.pop() as StoredComment;
      thread.push(toPublic(current));
      const replies = children.get(current.id) ?? [];
      for (let index = replies.length - 1; index >= 0; index -= 1) {
        stack.push(replies[index]);
      }
    }
    return thread;
  }

  editComment(id: string, actorId: string, content: string): Comment {
    const comment = this.comments.get(id);
    if (!comment) {
      throw new CommentError("NOT_FOUND", "comment does not exist");
    }
    if (comment.authorId !== actorId) {
      throw new CommentError("FORBIDDEN", "only the author may edit this comment");
    }
    if (comment.deletedAt !== null) {
      throw new CommentError("DELETED", "comment has been deleted");
    }

    comment.content = normalizeContent(content);
    comment.editedAt = this.now();
    return toPublic(comment);
  }

  deleteComment(id: string, actorId: string): DeleteResult {
    const comment = this.comments.get(id);
    if (!comment) {
      throw new CommentError("NOT_FOUND", "comment does not exist");
    }
    if (comment.authorId !== actorId) {
      throw new CommentError(
        "FORBIDDEN",
        "only the author may delete this comment",
      );
    }
    if (comment.deletedAt !== null) {
      throw new CommentError("DELETED", "comment has already been deleted");
    }

    const hasReplies = [...this.comments.values()].some(
      (candidate) => candidate.parentId === id,
    );

    if (hasReplies) {
      comment.deletedAt = this.now();
      comment.content = "";
      return { id, mode: "tombstoned" };
    }

    this.comments.delete(id);
    const postComments = this.byPost.get(comment.postId);
    if (postComments) {
      const index = postComments.indexOf(comment);
      if (index >= 0) postComments.splice(index, 1);
      if (postComments.length === 0) this.byPost.delete(comment.postId);
    }
    return { id, mode: "removed" };
  }
}

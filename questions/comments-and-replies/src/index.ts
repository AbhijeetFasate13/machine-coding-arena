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
  /** Injected millisecond clock. Defaults to Date.now. */
  now?: () => number;
  /** Injected comment id generator. Defaults to randomUUID. */
  id?: () => string;
}

export class CommentService {
  private readonly now: () => number;
  private readonly id: () => string;

  constructor(options: CommentServiceOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.id = options.id ?? (() => randomUUID());

    // TODO: prepare the indexes used for lookup, listing, and threads.
  }

  addComment(_input: AddCommentInput): Comment {
    throw new Error("Not implemented: CommentService.addComment");
  }

  getComment(_id: string): Comment | undefined {
    throw new Error("Not implemented: CommentService.getComment");
  }

  listByPost(_postId: string, _options: ListOptions = {}): CommentPage {
    throw new Error("Not implemented: CommentService.listByPost");
  }

  getThread(_commentId: string): Comment[] {
    throw new Error("Not implemented: CommentService.getThread");
  }

  editComment(_id: string, _actorId: string, _content: string): Comment {
    throw new Error("Not implemented: CommentService.editComment");
  }

  deleteComment(_id: string, _actorId: string): DeleteResult {
    throw new Error("Not implemented: CommentService.deleteComment");
  }
}

export type CommentState = "pending" | "approved" | "rejected";

export interface Comment {
  id: string;
  authorId: string;
  content: string;
  state: CommentState;
  createdAt: number;
  updatedAt: number;
}

export interface SubmitInput {
  authorId: string;
  content: string;
}

export interface BatchError {
  index: number;
  message: string;
}

export interface SubmitBatchResult {
  accepted: Comment[];
  errors: BatchError[];
}

export type ModerationErrorCode = "NOT_FOUND" | "INVALID_TRANSITION";

export class ModerationError extends Error {
  readonly code: ModerationErrorCode;

  constructor(code: ModerationErrorCode, message: string) {
    super(message);
    this.name = "ModerationError";
    this.code = code;
  }
}

export interface ModerationServiceOptions {
  now?: () => number;
  nextId?: () => string;
  maxContentLength?: number;
}

const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B-\u001F\u007F]/;

function assertAuthorId(authorId: unknown): asserts authorId is string {
  if (typeof authorId !== "string" || authorId.trim().length === 0) {
    throw new TypeError("authorId must be a non-empty string");
  }
}

function validateContent(content: unknown, maxLength: number): string {
  if (typeof content !== "string") {
    throw new TypeError("content must be a string");
  }

  const trimmed = content.trim();
  if (trimmed.length === 0) {
    throw new RangeError("content must not be empty");
  }
  if (trimmed.length > maxLength) {
    throw new RangeError(`content must not exceed ${maxLength} characters`);
  }
  if (CONTROL_CHARACTERS.test(trimmed)) {
    throw new RangeError("content must not contain control characters");
  }
  return trimmed;
}

export class ModerationService {
  private readonly now: () => number;
  private readonly nextId: () => string;
  private readonly maxContentLength: number;
  private readonly comments = new Map<string, Comment>();
  private readonly sequence = new Map<string, number>();
  private nextSequence = 0;

  constructor(options: ModerationServiceOptions = {}) {
    this.now = options.now ?? (() => Date.now());

    let generated = 0;
    this.nextId = options.nextId ?? (() => `comment-${++generated}`);

    const maxContentLength = options.maxContentLength ?? 500;
    if (!Number.isInteger(maxContentLength) || maxContentLength <= 0) {
      throw new RangeError("maxContentLength must be a positive integer");
    }
    this.maxContentLength = maxContentLength;
  }

  submitComment(input: SubmitInput): Comment {
    assertAuthorId(input.authorId);
    const content = validateContent(input.content, this.maxContentLength);
    const timestamp = this.now();
    const comment: Comment = {
      id: this.nextId(),
      authorId: input.authorId,
      content,
      state: "pending",
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    this.comments.set(comment.id, comment);
    this.sequence.set(comment.id, this.nextSequence);
    this.nextSequence += 1;
    return { ...comment };
  }

  submitBatch(inputs: SubmitInput[]): SubmitBatchResult {
    if (!Array.isArray(inputs)) {
      throw new TypeError("inputs must be an array");
    }

    const accepted: Comment[] = [];
    const errors: BatchError[] = [];

    for (const [index, input] of inputs.entries()) {
      try {
        accepted.push(this.submitComment(input));
      } catch (error) {
        errors.push({
          index,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return { accepted, errors };
  }

  async approve(id: string): Promise<Comment> {
    return this.decide(id, "approved");
  }

  async reject(id: string): Promise<Comment> {
    return this.decide(id, "rejected");
  }

  getComment(id: string): Comment | undefined {
    const comment = this.comments.get(id);
    return comment ? { ...comment } : undefined;
  }

  listByState(state: CommentState): Comment[] {
    return [...this.comments.values()]
      .filter((comment) => comment.state === state)
      .sort((a, b) => {
        if (a.createdAt !== b.createdAt) {
          return a.createdAt - b.createdAt;
        }
        return (this.sequence.get(a.id) ?? 0) - (this.sequence.get(b.id) ?? 0);
      })
      .map((comment) => ({ ...comment }));
  }

  private decide(id: string, target: "approved" | "rejected"): Comment {
    const comment = this.requireComment(id);

    if (comment.state === target) {
      return { ...comment };
    }
    if (comment.state !== "pending") {
      throw new ModerationError(
        "INVALID_TRANSITION",
        `cannot transition comment from ${comment.state} to ${target}`,
      );
    }

    comment.state = target;
    comment.updatedAt = this.now();
    return { ...comment };
  }

  private requireComment(id: string): Comment {
    const comment = this.comments.get(id);
    if (!comment) {
      throw new ModerationError("NOT_FOUND", `comment not found: ${id}`);
    }
    return comment;
  }
}

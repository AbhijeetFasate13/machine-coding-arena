import { randomUUID } from "node:crypto";
import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from "express";

export type IssueStatus = "open" | "in_progress" | "closed";
export type IssuePriority = "low" | "medium" | "high";

export interface Issue {
  id: string;
  title: string;
  description: string;
  status: IssueStatus;
  priority: IssuePriority;
  ownerId: string;
  teamId: string;
  version: number;
  createdAt: number;
  updatedAt: number;
}

export interface Principal {
  userId: string;
  teamId: string;
}

export interface CreateAppOptions {
  tokens?: Record<string, Principal>;
  now?: () => number;
  generateId?: () => string;
}

const STATUSES: readonly IssueStatus[] = ["open", "in_progress", "closed"];
const PRIORITIES: readonly IssuePriority[] = ["low", "medium", "high"];
const CREATE_FIELDS = new Set(["title", "description", "priority", "teamId"]);
const PATCH_FIELDS = new Set(["title", "description", "status", "priority", "version"]);
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;
const MAX_TITLE = 120;
const MAX_DESCRIPTION = 2000;
const MAX_IDEMPOTENCY_KEY = 64;

interface IdempotencyRecord {
  fingerprint: string;
  issue: Issue;
}

interface CursorPosition {
  createdAt: number;
  id: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(
  res: Response,
  status: number,
  error: string,
  extra?: Record<string, unknown>,
): void {
  res.status(status).json(extra ? { error, ...extra } : { error });
}

function validationError(res: Response, details: string[]): void {
  fail(res, 422, "validation_error", { details });
}

function canonicalize(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalize(entry)).join(",")}]`;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const entries = Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalize(record[key])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function authenticate(
  req: Request,
  tokens: Map<string, Principal>,
): Principal | undefined {
  const header = req.get("authorization");
  if (!header) return undefined;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!match) return undefined;
  return tokens.get(match[1]);
}

function canAccess(issue: Issue, principal: Principal): boolean {
  return issue.ownerId === principal.userId || issue.teamId === principal.teamId;
}

function encodeCursor(issue: Issue): string {
  return Buffer.from(JSON.stringify([issue.createdAt, issue.id]), "utf8").toString(
    "base64url",
  );
}

function decodeCursor(raw: string): CursorPosition | undefined {
  try {
    const decoded = Buffer.from(raw, "base64url").toString("utf8");
    const parsed: unknown = JSON.parse(decoded);
    if (!Array.isArray(parsed) || parsed.length !== 2) return undefined;
    const [createdAt, id] = parsed;
    if (
      typeof createdAt !== "number" ||
      !Number.isInteger(createdAt) ||
      createdAt < 0
    ) {
      return undefined;
    }
    if (typeof id !== "string" || id.length === 0) return undefined;
    return { createdAt, id };
  } catch {
    return undefined;
  }
}

function isAfter(issue: Issue, cursor: CursorPosition): boolean {
  if (issue.createdAt !== cursor.createdAt) return issue.createdAt > cursor.createdAt;
  return issue.id > cursor.id;
}

function validateTitle(value: unknown, details: string[]): void {
  if (typeof value !== "string" || value.trim().length === 0) {
    details.push("title must be a non-empty string");
    return;
  }
  if (value.length > MAX_TITLE) {
    details.push(`title must be at most ${MAX_TITLE} characters`);
  }
}

function validateDescription(value: unknown, details: string[]): void {
  if (typeof value !== "string") {
    details.push("description must be a string");
    return;
  }
  if (value.length > MAX_DESCRIPTION) {
    details.push(`description must be at most ${MAX_DESCRIPTION} characters`);
  }
}

function validateStatus(value: unknown, details: string[]): void {
  if (typeof value !== "string" || !STATUSES.includes(value as IssueStatus)) {
    details.push("status must be one of open, in_progress, closed");
  }
}

function validatePriority(value: unknown, details: string[]): void {
  if (typeof value !== "string" || !PRIORITIES.includes(value as IssuePriority)) {
    details.push("priority must be one of low, medium, high");
  }
}

export function createApp(options: CreateAppOptions = {}): Express {
  const now = options.now ?? (() => Date.now());
  const generateId = options.generateId ?? (() => randomUUID());
  const tokens = new Map(Object.entries(options.tokens ?? {}));
  const issues = new Map<string, Issue>();
  const idempotency = new Map<string, IdempotencyRecord>();

  const app = express();
  app.use(express.json());

  app.post("/issues", (req: Request, res: Response) => {
    const principal = authenticate(req, tokens);
    if (!principal) return fail(res, 401, "unauthorized");

    const key = req.get("idempotency-key");
    if (key === undefined || key.trim().length === 0) {
      return fail(res, 400, "idempotency_key_required");
    }
    if (key.length > MAX_IDEMPOTENCY_KEY) {
      return fail(res, 400, "invalid_idempotency_key");
    }

    const body: unknown = req.body;
    const fingerprint = canonicalize(body);
    const scope = `${principal.userId}\u0000${key}`;
    const recorded = idempotency.get(scope);
    if (recorded) {
      if (recorded.fingerprint !== fingerprint) {
        return fail(res, 409, "idempotency_conflict");
      }
      res.set("Idempotent-Replayed", "true");
      return res.status(201).json({ issue: recorded.issue });
    }

    if (!isRecord(body)) return fail(res, 400, "invalid_body");

    const details: string[] = [];
    for (const field of Object.keys(body)) {
      if (!CREATE_FIELDS.has(field)) details.push(`unknown field: ${field}`);
    }
    validateTitle(body.title, details);
    if (body.description !== undefined) {
      validateDescription(body.description, details);
    }
    if (body.priority !== undefined) validatePriority(body.priority, details);
    if (body.teamId !== undefined) {
      if (typeof body.teamId !== "string" || body.teamId.trim().length === 0) {
        details.push("teamId must be a non-empty string");
      }
    }
    if (details.length > 0) return validationError(res, details);

    const teamId = (body.teamId as string | undefined) ?? principal.teamId;
    if (teamId !== principal.teamId) return fail(res, 403, "forbidden");

    const timestamp = now();
    const issue: Issue = {
      id: generateId(),
      title: body.title as string,
      description: (body.description as string | undefined) ?? "",
      status: "open",
      priority: (body.priority as IssuePriority | undefined) ?? "medium",
      ownerId: principal.userId,
      teamId,
      version: 1,
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    issues.set(issue.id, issue);
    idempotency.set(scope, { fingerprint, issue });
    res.status(201).json({ issue });
  });

  app.get("/issues/:id", (req: Request, res: Response) => {
    const principal = authenticate(req, tokens);
    if (!principal) return fail(res, 401, "unauthorized");

    const id = req.params.id;
    if (typeof id !== "string") return fail(res, 404, "not_found");
    const issue = issues.get(id);
    if (!issue) return fail(res, 404, "not_found");
    if (!canAccess(issue, principal)) return fail(res, 403, "forbidden");

    res.json({ issue });
  });

  app.patch("/issues/:id", (req: Request, res: Response) => {
    const principal = authenticate(req, tokens);
    if (!principal) return fail(res, 401, "unauthorized");

    const body: unknown = req.body;
    if (!isRecord(body)) return fail(res, 400, "invalid_body");

    const header = req.get("if-match");
    let headerVersion: number | undefined;
    if (header !== undefined) {
      const match = /^(?:"([1-9]\d*)"|([1-9]\d*))$/.exec(header.trim());
      if (!match) return fail(res, 400, "invalid_version");
      headerVersion = Number(match[1] ?? match[2]);
    }

    let bodyVersion: number | undefined;
    if (body.version !== undefined) {
      if (
        typeof body.version !== "number" ||
        !Number.isInteger(body.version) ||
        body.version <= 0
      ) {
        return fail(res, 400, "invalid_version");
      }
      bodyVersion = body.version;
    }

    if (headerVersion === undefined && bodyVersion === undefined) {
      return fail(res, 428, "precondition_required");
    }
    if (
      headerVersion !== undefined &&
      bodyVersion !== undefined &&
      headerVersion !== bodyVersion
    ) {
      return fail(res, 409, "version_conflict");
    }
    const expectedVersion = headerVersion ?? (bodyVersion as number);

    const details: string[] = [];
    for (const field of Object.keys(body)) {
      if (!PATCH_FIELDS.has(field)) details.push(`unknown field: ${field}`);
    }
    const mutations = ["title", "description", "status", "priority"].filter(
      (field) => body[field] !== undefined,
    );
    if (mutations.length === 0) {
      details.push("at least one of title, description, status, priority is required");
    }
    if (body.title !== undefined) validateTitle(body.title, details);
    if (body.description !== undefined) {
      validateDescription(body.description, details);
    }
    if (body.status !== undefined) validateStatus(body.status, details);
    if (body.priority !== undefined) validatePriority(body.priority, details);
    if (details.length > 0) return validationError(res, details);

    const issueId = req.params.id;
    if (typeof issueId !== "string") return fail(res, 404, "not_found");
    const issue = issues.get(issueId);
    if (!issue) return fail(res, 404, "not_found");
    if (!canAccess(issue, principal)) return fail(res, 403, "forbidden");
    if (issue.status === "closed") return fail(res, 409, "issue_closed");
    if (issue.version !== expectedVersion) {
      return fail(res, 412, "version_mismatch", { currentVersion: issue.version });
    }

    const updated: Issue = {
      ...issue,
      title: (body.title as string | undefined) ?? issue.title,
      description: (body.description as string | undefined) ?? issue.description,
      status: (body.status as IssueStatus | undefined) ?? issue.status,
      priority: (body.priority as IssuePriority | undefined) ?? issue.priority,
      version: issue.version + 1,
      updatedAt: now(),
    };
    issues.set(issue.id, updated);
    res.json({ issue: updated });
  });

  app.get("/issues", (req: Request, res: Response) => {
    const principal = authenticate(req, tokens);
    if (!principal) return fail(res, 401, "unauthorized");

    let limit = DEFAULT_LIMIT;
    const rawLimit = req.query.limit;
    if (rawLimit !== undefined) {
      if (typeof rawLimit !== "string" || !/^\d+$/.test(rawLimit)) {
        return fail(res, 400, "invalid_limit");
      }
      limit = Number(rawLimit);
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
        return fail(res, 400, "invalid_limit");
      }
    }

    let cursor: CursorPosition | undefined;
    const rawCursor = req.query.cursor;
    if (rawCursor !== undefined) {
      if (typeof rawCursor !== "string") return fail(res, 400, "invalid_cursor");
      cursor = decodeCursor(rawCursor);
      if (!cursor) return fail(res, 400, "invalid_cursor");
    }

    const visible = [...issues.values()]
      .filter((issue) => canAccess(issue, principal))
      .sort((a, b) => {
        if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
        if (a.id < b.id) return -1;
        if (a.id > b.id) return 1;
        return 0;
      })
      .filter((issue) => (cursor ? isAfter(issue, cursor) : true));

    const page = visible.slice(0, limit);
    const nextCursor =
      visible.length > limit && page.length > 0
        ? encodeCursor(page[page.length - 1])
        : null;

    res.json({ issues: page, nextCursor });
  });

  app.use(
    (err: unknown, _req: Request, res: Response, _next: NextFunction): void => {
      if (
        err instanceof SyntaxError &&
        isRecord(err) &&
        (err as { status?: unknown }).status === 400
      ) {
        fail(res, 400, "invalid_json");
        return;
      }
      fail(res, 500, "internal_error");
    },
  );

  return app;
}

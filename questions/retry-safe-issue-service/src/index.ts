import { randomUUID } from "node:crypto";
import express, { type Express, type Request, type Response } from "express";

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
  /** Bearer token -> principal. Defaults to an empty directory. */
  tokens?: Record<string, Principal>;
  /** Millisecond clock. Defaults to Date.now. */
  now?: () => number;
  /** Issue ID generator. Defaults to randomUUID. */
  generateId?: () => string;
}

export function createApp(options: CreateAppOptions = {}): Express {
  const now = options.now ?? (() => Date.now());
  const generateId = options.generateId ?? (() => randomUUID());
  const tokens = new Map(Object.entries(options.tokens ?? {}));
  const issues = new Map<string, Issue>();
  const idempotency = new Map<string, unknown>();

  const app = express();
  app.use(express.json());

  app.post("/issues", (_req: Request, _res: Response) => {
    void now;
    void generateId;
    void tokens;
    void issues;
    void idempotency;
    throw new Error("Not implemented: POST /issues");
  });

  app.get("/issues/:id", (_req: Request, _res: Response) => {
    throw new Error("Not implemented: GET /issues/:id");
  });

  app.patch("/issues/:id", (_req: Request, _res: Response) => {
    throw new Error("Not implemented: PATCH /issues/:id");
  });

  app.get("/issues", (_req: Request, _res: Response) => {
    throw new Error("Not implemented: GET /issues");
  });

  return app;
}

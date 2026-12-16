import Database from "better-sqlite3";

export interface MovieInput {
  externalId: string;
  title: string;
}

export interface ImportedMovie {
  movieId: number;
  externalId: string;
  actorId: string;
  title: string;
  created: boolean;
}

export interface Notification {
  id: number;
  userId: string;
  actorId: string;
  movieId: number;
  externalId: string;
  title: string;
  createdAt: number;
}

export interface ActorFollowOptions {
  /** SQLite database path. Defaults to an in-memory database. */
  dbPath?: string;
  /** Injected millisecond clock. Defaults to Date.now. */
  now?: () => number;
}

export class MovieConflictError extends Error {
  readonly externalId: string;
  readonly existingActorId: string;
  readonly incomingActorId: string;

  constructor(externalId: string, existingActorId: string, incomingActorId: string) {
    super(
      `external movie id ${externalId} already belongs to actor ${existingActorId}, not ${incomingActorId}`,
    );
    this.name = "MovieConflictError";
    this.externalId = externalId;
    this.existingActorId = existingActorId;
    this.incomingActorId = incomingActorId;
  }
}

interface MovieRow {
  id: number;
  external_id: string;
  actor_id: string;
  title: string;
}

interface InboxRow {
  id: number;
  user_id: string;
  actor_id: string;
  movie_id: number;
  created_at: number;
  external_id: string;
  title: string;
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS follows (
    follower_id TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (follower_id, actor_id)
  );

  CREATE TABLE IF NOT EXISTS movies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    external_id TEXT NOT NULL UNIQUE,
    actor_id TEXT NOT NULL,
    title TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    movie_id INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE (user_id, movie_id),
    FOREIGN KEY (movie_id) REFERENCES movies(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications (user_id, id);
  CREATE INDEX IF NOT EXISTS idx_follows_actor ON follows (actor_id, follower_id);
`;

export class ActorFollowService {
  private readonly db: Database.Database;
  private readonly now: () => number;
  private closed = false;

  constructor(options: ActorFollowOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.db = new Database(options.dbPath ?? ":memory:");
    this.db.pragma("foreign_keys = ON");
    this.db.exec(SCHEMA);
  }

  follow(followerId: string, actorId: string): void {
    assertId(followerId, "followerId");
    assertId(actorId, "actorId");
    this.db
      .prepare(
        "INSERT OR IGNORE INTO follows (follower_id, actor_id, created_at) VALUES (?, ?, ?)",
      )
      .run(followerId, actorId, this.now());
  }

  unfollow(followerId: string, actorId: string): void {
    assertId(followerId, "followerId");
    assertId(actorId, "actorId");
    const remove = this.db.transaction(() => {
      this.db
        .prepare("DELETE FROM follows WHERE follower_id = ? AND actor_id = ?")
        .run(followerId, actorId);
      this.db
        .prepare("DELETE FROM notifications WHERE user_id = ? AND actor_id = ?")
        .run(followerId, actorId);
    });
    remove();
  }

  importMovie(actorId: string, movie: MovieInput): ImportedMovie {
    assertId(actorId, "actorId");
    if (!movie || typeof movie !== "object") {
      throw new TypeError("movie must be an object");
    }
    assertId(movie.externalId, "movie.externalId");
    assertId(movie.title, "movie.title");

    const importOne = this.db.transaction((): ImportedMovie => {
      const existing = this.db
        .prepare("SELECT id, external_id, actor_id, title FROM movies WHERE external_id = ?")
        .get(movie.externalId) as MovieRow | undefined;

      if (existing) {
        if (existing.actor_id !== actorId) {
          throw new MovieConflictError(movie.externalId, existing.actor_id, actorId);
        }
        return {
          movieId: existing.id,
          externalId: existing.external_id,
          actorId: existing.actor_id,
          title: existing.title,
          created: false,
        };
      }

      const now = this.now();
      const inserted = this.db
        .prepare(
          "INSERT INTO movies (external_id, actor_id, title, created_at) VALUES (?, ?, ?, ?)",
        )
        .run(movie.externalId, actorId, movie.title, now);
      const movieId = Number(inserted.lastInsertRowid);

      const followers = this.db
        .prepare("SELECT follower_id FROM follows WHERE actor_id = ? ORDER BY follower_id")
        .all(actorId) as { follower_id: string }[];
      const notify = this.db.prepare(
        "INSERT OR IGNORE INTO notifications (user_id, actor_id, movie_id, created_at) VALUES (?, ?, ?, ?)",
      );
      for (const follower of followers) {
        notify.run(follower.follower_id, actorId, movieId, now);
      }

      return {
        movieId,
        externalId: movie.externalId,
        actorId,
        title: movie.title,
        created: true,
      };
    });

    return importOne();
  }

  getInbox(userId: string): Notification[] {
    assertId(userId, "userId");
    const rows = this.db
      .prepare(
        `SELECT n.id, n.user_id, n.actor_id, n.movie_id, n.created_at, m.external_id, m.title
         FROM notifications n
         JOIN movies m ON m.id = n.movie_id
         WHERE n.user_id = ?
         ORDER BY n.id DESC`,
      )
      .all(userId) as InboxRow[];

    return rows.map((row) => ({
      id: row.id,
      userId: row.user_id,
      actorId: row.actor_id,
      movieId: row.movie_id,
      externalId: row.external_id,
      title: row.title,
      createdAt: row.created_at,
    }));
  }

  getSubscribers(actorId: string): string[] {
    assertId(actorId, "actorId");
    const rows = this.db
      .prepare("SELECT follower_id FROM follows WHERE actor_id = ? ORDER BY follower_id ASC")
      .all(actorId) as { follower_id: string }[];
    return rows.map((row) => row.follower_id);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.db.close();
  }
}

function assertId(value: string, name: string): void {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(`${name} must be a non-empty string`);
  }
}

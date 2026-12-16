import Database from "better-sqlite3";

export interface Watchlist {
  id: number;
  ownerId: string;
  name: string;
  movieIds: string[];
  createdAt: number;
}

export interface WatchlistOptions {
  dbPath?: string;
  now?: () => number;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS watchlists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS watchlist_movies (
  watchlist_id INTEGER NOT NULL REFERENCES watchlists(id) ON DELETE CASCADE,
  movie_id TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  PRIMARY KEY (watchlist_id, movie_id)
);
`;

interface WatchlistRow {
  id: number;
  owner_id: string;
  name: string;
  created_at: number;
}

function assertNonEmpty(value: unknown, name: string): asserts value is string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(`${name} must be a non-empty string`);
  }
}

function assertId(id: unknown): asserts id is number {
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) {
    throw new TypeError("id must be a positive integer");
  }
}

export class WatchlistService {
  private readonly db: Database.Database;
  private readonly now: () => number;
  private closed = false;

  constructor(options: WatchlistOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.db = new Database(options.dbPath ?? ":memory:");
    this.db.pragma("foreign_keys = ON");
    this.db.exec(SCHEMA);
  }

  createWatchlist(ownerId: string, name: string): Watchlist {
    assertNonEmpty(ownerId, "ownerId");
    assertNonEmpty(name, "name");
    const createdAt = this.now();
    const inserted = this.db
      .prepare("INSERT INTO watchlists (owner_id, name, created_at) VALUES (?, ?, ?)")
      .run(ownerId, name, createdAt);
    return this.getWatchlist(Number(inserted.lastInsertRowid), ownerId);
  }

  listWatchlists(ownerId: string): Watchlist[] {
    assertNonEmpty(ownerId, "ownerId");
    const rows = this.db
      .prepare("SELECT * FROM watchlists WHERE owner_id = ? ORDER BY id ASC")
      .all(ownerId) as WatchlistRow[];
    return rows.map((row) => this.toWatchlist(row));
  }

  getWatchlist(id: number, ownerId: string): Watchlist {
    assertId(id);
    assertNonEmpty(ownerId, "ownerId");
    const row = this.requireOwned(id, ownerId);
    return this.toWatchlist(row);
  }

  addMovie(id: number, ownerId: string, movieId: string): Watchlist {
    assertId(id);
    assertNonEmpty(ownerId, "ownerId");
    assertNonEmpty(movieId, "movieId");
    this.requireOwned(id, ownerId);
    this.db
      .prepare("INSERT OR IGNORE INTO watchlist_movies (watchlist_id, movie_id, added_at) VALUES (?, ?, ?)")
      .run(id, movieId, this.now());
    return this.getWatchlist(id, ownerId);
  }

  removeMovie(id: number, ownerId: string, movieId: string): Watchlist {
    assertId(id);
    assertNonEmpty(ownerId, "ownerId");
    assertNonEmpty(movieId, "movieId");
    this.requireOwned(id, ownerId);
    this.db
      .prepare("DELETE FROM watchlist_movies WHERE watchlist_id = ? AND movie_id = ?")
      .run(id, movieId);
    return this.getWatchlist(id, ownerId);
  }

  renameWatchlist(id: number, ownerId: string, name: string): Watchlist {
    assertId(id);
    assertNonEmpty(ownerId, "ownerId");
    assertNonEmpty(name, "name");
    this.requireOwned(id, ownerId);
    this.db.prepare("UPDATE watchlists SET name = ? WHERE id = ?").run(name, id);
    return this.getWatchlist(id, ownerId);
  }

  deleteWatchlist(id: number, ownerId: string): boolean {
    assertId(id);
    assertNonEmpty(ownerId, "ownerId");
    const row = this.db.prepare("SELECT * FROM watchlists WHERE id = ?").get(id) as
      | WatchlistRow
      | undefined;
    if (!row) return false;
    if (row.owner_id !== ownerId) throw new Error("forbidden");
    const remove = this.db.transaction(() => {
      this.db.prepare("DELETE FROM watchlist_movies WHERE watchlist_id = ?").run(id);
      this.db.prepare("DELETE FROM watchlists WHERE id = ?").run(id);
    });
    remove();
    return true;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.db.close();
  }

  private requireOwned(id: number, ownerId: string): WatchlistRow {
    const row = this.db.prepare("SELECT * FROM watchlists WHERE id = ?").get(id) as
      | WatchlistRow
      | undefined;
    if (!row) throw new Error("watchlist not found");
    if (row.owner_id !== ownerId) throw new Error("forbidden");
    return row;
  }

  private toWatchlist(row: WatchlistRow): Watchlist {
    const movies = this.db
      .prepare(
        "SELECT movie_id FROM watchlist_movies WHERE watchlist_id = ? ORDER BY added_at ASC, movie_id ASC",
      )
      .all(row.id) as { movie_id: string }[];
    return {
      id: row.id,
      ownerId: row.owner_id,
      name: row.name,
      movieIds: movies.map((m) => m.movie_id),
      createdAt: row.created_at,
    };
  }
}

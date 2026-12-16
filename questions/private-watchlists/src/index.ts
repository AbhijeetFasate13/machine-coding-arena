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
  watchlist_id INTEGER NOT NULL,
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

export class WatchlistService {
  private readonly db: Database.Database;
  private readonly now: () => number;
  private closed = false;

  constructor(options: WatchlistOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.db = new Database(options.dbPath ?? ":memory:");
    this.db.exec(SCHEMA);
  }

  createWatchlist(ownerId: string, name: string): Watchlist {
    const createdAt = this.now();
    const inserted = this.db
      .prepare("INSERT INTO watchlists (owner_id, name, created_at) VALUES (?, ?, ?)")
      .run(ownerId, name, createdAt);
    return this.getWatchlist(Number(inserted.lastInsertRowid), ownerId);
  }

  listWatchlists(_ownerId: string): Watchlist[] {
    const rows = this.db
      .prepare("SELECT * FROM watchlists ORDER BY id ASC")
      .all() as WatchlistRow[];
    return rows.map((row) => this.toWatchlist(row));
  }

  getWatchlist(id: number, _ownerId: string): Watchlist {
    const row = this.db.prepare("SELECT * FROM watchlists WHERE id = ?").get(id) as
      | WatchlistRow
      | undefined;
    if (!row) throw new Error("watchlist not found");
    return this.toWatchlist(row);
  }

  addMovie(id: number, _ownerId: string, movieId: string): Watchlist {
    this.db
      .prepare("INSERT INTO watchlist_movies (watchlist_id, movie_id, added_at) VALUES (?, ?, ?)")
      .run(id, movieId, this.now());
    return this.getWatchlist(id, _ownerId);
  }

  removeMovie(id: number, _ownerId: string, movieId: string): Watchlist {
    this.db
      .prepare("DELETE FROM watchlist_movies WHERE watchlist_id = ? AND movie_id = ?")
      .run(id, movieId);
    return this.getWatchlist(id, _ownerId);
  }

  renameWatchlist(id: number, _ownerId: string, name: string): Watchlist {
    this.db.prepare("UPDATE watchlists SET name = ? WHERE id = ?").run(name, id);
    return this.getWatchlist(id, _ownerId);
  }

  deleteWatchlist(id: number, _ownerId: string): boolean {
    const existing = this.db.prepare("SELECT id FROM watchlists WHERE id = ?").get(id);
    if (!existing) return false;
    this.db.prepare("DELETE FROM watchlists WHERE id = ?").run(id);
    return true;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.db.close();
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

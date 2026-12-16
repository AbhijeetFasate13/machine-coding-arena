import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WatchlistService } from "../src/index.js";

const services: WatchlistService[] = [];
const dirs: string[] = [];

function make(dbPath?: string, now = () => 5000): WatchlistService {
  const service = new WatchlistService({ dbPath, now });
  services.push(service);
  return service;
}

afterEach(async () => {
  while (services.length) services.pop()?.close();
  while (dirs.length) {
    const dir = dirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe("ownership", () => {
  it("lists only the caller's watchlists", () => {
    const service = make();
    service.createWatchlist("alice", "Alice list");
    service.createWatchlist("bob", "Bob list");
    expect(service.listWatchlists("alice").map((w) => w.name)).toEqual(["Alice list"]);
    expect(service.listWatchlists("bob").map((w) => w.name)).toEqual(["Bob list"]);
    expect(service.listWatchlists("carol")).toEqual([]);
  });

  it("forbids every operation by another owner and hides nothing else", () => {
    const service = make();
    const list = service.createWatchlist("alice", "Favorites");
    service.addMovie(list.id, "alice", "m1");

    expect(() => service.getWatchlist(list.id, "bob")).toThrow(/forbidden/);
    expect(() => service.addMovie(list.id, "bob", "m2")).toThrow(/forbidden/);
    expect(() => service.removeMovie(list.id, "bob", "m1")).toThrow(/forbidden/);
    expect(() => service.renameWatchlist(list.id, "bob", "Hijacked")).toThrow(/forbidden/);
    expect(() => service.deleteWatchlist(list.id, "bob")).toThrow(/forbidden/);

    const after = service.getWatchlist(list.id, "alice");
    expect(after).toMatchObject({ name: "Favorites", movieIds: ["m1"] });
  });

  it("throws not-found for missing ids (including after delete)", () => {
    const service = make();
    expect(() => service.getWatchlist(999, "alice")).toThrow(/not found/);
    expect(() => service.addMovie(999, "alice", "m1")).toThrow(/not found/);
    expect(service.deleteWatchlist(999, "alice")).toBe(false);
  });
});

describe("membership", () => {
  it("adds movies idempotently and keeps insertion order", () => {
    let time = 1000;
    const service = make(undefined, () => time);
    const list = service.createWatchlist("alice", "Queue");
    service.addMovie(list.id, "alice", "m2");
    time = 2000;
    service.addMovie(list.id, "alice", "m1");
    const again = service.addMovie(list.id, "alice", "m2"); // duplicate: no-op
    expect(again.movieIds).toEqual(["m2", "m1"]);
    expect(service.getWatchlist(list.id, "alice").movieIds).toEqual(["m2", "m1"]);
  });

  it("removes movies idempotently", () => {
    const service = make();
    const list = service.createWatchlist("alice", "Queue");
    service.addMovie(list.id, "alice", "m1");
    service.addMovie(list.id, "alice", "m2");
    expect(service.removeMovie(list.id, "alice", "m1").movieIds).toEqual(["m2"]);
    expect(service.removeMovie(list.id, "alice", "m1").movieIds).toEqual(["m2"]);
    expect(service.removeMovie(list.id, "alice", "ghost").movieIds).toEqual(["m2"]);
  });

  it("keeps lists independent even for the same movie", () => {
    const service = make();
    const a = service.createWatchlist("alice", "A");
    const b = service.createWatchlist("alice", "B");
    service.addMovie(a.id, "alice", "shared");
    service.addMovie(b.id, "alice", "shared");
    service.removeMovie(a.id, "alice", "shared");
    expect(service.getWatchlist(a.id, "alice").movieIds).toEqual([]);
    expect(service.getWatchlist(b.id, "alice").movieIds).toEqual(["shared"]);
  });
});

describe("lifecycle and validation", () => {
  it("renames and deletes only the owner's list, freeing nothing else", () => {
    const service = make();
    const list = service.createWatchlist("alice", "Old name");
    expect(service.renameWatchlist(list.id, "alice", "New name").name).toBe("New name");

    expect(service.deleteWatchlist(list.id, "alice")).toBe(true);
    expect(service.deleteWatchlist(list.id, "alice")).toBe(false);
    expect(() => service.getWatchlist(list.id, "alice")).toThrow(/not found/);
    expect(service.listWatchlists("alice")).toEqual([]);
  });

  it("validates owners, names, and movie ids", () => {
    const service = make();
    expect(() => service.createWatchlist("", "x")).toThrow(TypeError);
    expect(() => service.createWatchlist("alice", " ")).toThrow(TypeError);
    const list = service.createWatchlist("alice", "L");
    expect(() => service.addMovie(list.id, "alice", "")).toThrow(TypeError);
    expect(() => service.renameWatchlist(list.id, "alice", "")).toThrow(TypeError);
    expect(() => service.getWatchlist(0, "alice")).toThrow(TypeError);
  });

  it("returns detached snapshots", () => {
    const service = make();
    const list = service.createWatchlist("alice", "L");
    service.addMovie(list.id, "alice", "m1");
    const snap = service.getWatchlist(list.id, "alice");
    snap.movieIds.push("evil");
    snap.name = "evil";
    expect(service.getWatchlist(list.id, "alice")).toMatchObject({ name: "L", movieIds: ["m1"] });
  });

  it("persists across a reopen", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "mc-watchlist-"));
    dirs.push(dir);
    const dbPath = path.join(dir, "arena.db");

    const first = make(dbPath);
    const list = first.createWatchlist("alice", "Persisted");
    first.addMovie(list.id, "alice", "m1");
    first.close();
    services.splice(services.indexOf(first), 1);

    const second = make(dbPath);
    const reopened = second.listWatchlists("alice");
    expect(reopened).toHaveLength(1);
    expect(reopened[0]).toMatchObject({ name: "Persisted", movieIds: ["m1"] });
    expect(second.listWatchlists("bob")).toEqual([]);
  });
});

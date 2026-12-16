import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ActorFollowService,
  MovieConflictError,
} from "../src/index.js";

const services: ActorFollowService[] = [];
const dirs: string[] = [];

function make(now = () => 1000, dbPath?: string): ActorFollowService {
  const service = new ActorFollowService({ now, dbPath });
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

describe("ActorFollowService — follows", () => {
  it("returns subscribers in ascending order without duplicates", () => {
    const service = make();
    service.follow("zoe", "actor-1");
    service.follow("amy", "actor-1");
    service.follow("amy", "actor-1"); // idempotent
    service.follow("amy", "actor-2");
    expect(service.getSubscribers("actor-1")).toEqual(["amy", "zoe"]);
    expect(service.getSubscribers("actor-2")).toEqual(["amy"]);
    expect(service.getSubscribers("nobody")).toEqual([]);
  });

  it("unfollow removes the subscription and is idempotent", () => {
    const service = make();
    service.follow("amy", "actor-1");
    service.unfollow("amy", "actor-1");
    service.unfollow("amy", "actor-1");
    expect(service.getSubscribers("actor-1")).toEqual([]);
  });

  it("rejects empty identifiers", () => {
    const service = make();
    expect(() => service.follow("", "actor-1")).toThrow(TypeError);
    expect(() => service.follow("amy", " ")).toThrow(TypeError);
    expect(() => service.getInbox("")).toThrow(TypeError);
    expect(() => service.importMovie("actor-1", { externalId: "", title: "X" })).toThrow(TypeError);
    expect(() => service.importMovie("actor-1", { externalId: "m1", title: "" })).toThrow(TypeError);
  });
});

describe("ActorFollowService — imports and notifications", () => {
  it("notifies each follower exactly once on a new movie", () => {
    const service = make();
    service.follow("amy", "actor-1");
    service.follow("zoe", "actor-1");
    const result = service.importMovie("actor-1", { externalId: "m1", title: "First" });
    expect(result).toMatchObject({ externalId: "m1", actorId: "actor-1", title: "First", created: true });
    expect(result.movieId).toBeTypeOf("number");

    const amy = service.getInbox("amy");
    expect(amy).toHaveLength(1);
    expect(amy[0]).toMatchObject({
      userId: "amy",
      actorId: "actor-1",
      movieId: result.movieId,
      externalId: "m1",
      title: "First",
      createdAt: 1000,
    });
    expect(service.getInbox("zoe")).toHaveLength(1);
    expect(service.getInbox("stranger")).toEqual([]);
  });

  it("does not notify users who follow after the import", () => {
    const service = make();
    service.importMovie("actor-1", { externalId: "m1", title: "First" });
    service.follow("amy", "actor-1");
    expect(service.getInbox("amy")).toEqual([]);
  });

  it("treats a repeated import as idempotent and sends no duplicates", () => {
    const service = make();
    service.follow("amy", "actor-1");
    const first = service.importMovie("actor-1", { externalId: "m1", title: "First" });
    const second = service.importMovie("actor-1", { externalId: "m1", title: "First" });
    expect(second).toMatchObject({ movieId: first.movieId, created: false });
    expect(service.getInbox("amy")).toHaveLength(1);
  });

  it("detects conflicts when an external id belongs to another actor", () => {
    const service = make();
    service.follow("amy", "actor-2");
    service.importMovie("actor-1", { externalId: "m1", title: "First" });

    let caught: unknown;
    try {
      service.importMovie("actor-2", { externalId: "m1", title: "Hijacked" });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(MovieConflictError);
    expect(caught as MovieConflictError).toMatchObject({
      externalId: "m1",
      existingActorId: "actor-1",
      incomingActorId: "actor-2",
    });
    // The original owner's followers were not notified by the failed import,
    // and the new actor's followers got nothing either.
    expect(service.getInbox("amy")).toEqual([]);
  });

  it("orders the inbox newest first", () => {
    let time = 1000;
    const service = make(() => time);
    service.follow("amy", "actor-1");
    service.importMovie("actor-1", { externalId: "m1", title: "First" });
    time = 2000;
    service.importMovie("actor-1", { externalId: "m2", title: "Second" });
    expect(service.getInbox("amy").map((n) => n.externalId)).toEqual(["m2", "m1"]);
  });

  it("unfollow drops pending notices from that actor only", () => {
    const service = make();
    service.follow("amy", "actor-1");
    service.follow("amy", "actor-2");
    service.importMovie("actor-1", { externalId: "m1", title: "First" });
    service.importMovie("actor-2", { externalId: "m2", title: "Other" });

    service.unfollow("amy", "actor-1");
    expect(service.getInbox("amy").map((n) => n.externalId)).toEqual(["m2"]);

    service.importMovie("actor-1", { externalId: "m3", title: "Third" });
    expect(service.getInbox("amy").map((n) => n.externalId)).toEqual(["m2"]);
  });

  it("returns detached inbox snapshots", () => {
    const service = make();
    service.follow("amy", "actor-1");
    service.importMovie("actor-1", { externalId: "m1", title: "First" });

    const inbox = service.getInbox("amy");
    inbox[0]!.title = "mutated";
    inbox.length = 0;

    const fresh = service.getInbox("amy");
    expect(fresh).toHaveLength(1);
    expect(fresh[0]!.title).toBe("First");
  });
});

describe("ActorFollowService — persistence", () => {
  it("persists follows, movies, and notices across a reopen", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "mc-actor-"));
    dirs.push(dir);
    const dbPath = path.join(dir, "arena.db");

    const first = make(() => 1000, dbPath);
    first.follow("amy", "actor-1");
    first.importMovie("actor-1", { externalId: "m1", title: "First" });
    first.close();
    services.splice(services.indexOf(first), 1);

    const second = make(() => 2000, dbPath);
    expect(second.getSubscribers("actor-1")).toEqual(["amy"]);
    expect(second.getInbox("amy")).toHaveLength(1);
    const again = second.importMovie("actor-1", { externalId: "m1", title: "First" });
    expect(again.created).toBe(false);
    expect(second.getInbox("amy")).toHaveLength(1);
  });
});

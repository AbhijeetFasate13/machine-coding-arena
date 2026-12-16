import { describe, expect, it } from "vitest";
import { ContentAdmissionService } from "../src/index.js";

describe("keyword matching", () => {
  it("allows clean content and reports ok", () => {
    const service = new ContentAdmissionService();
    service.addKeyword("spam");
    expect(service.check({ authorId: "u1", content: "a lovely day" })).toEqual({
      allowed: true,
      reason: "ok",
      matchedKeyword: null,
      strikes: 0,
    });
  });

  it("matches whole words case-insensitively, not substrings", () => {
    const service = new ContentAdmissionService();
    service.addKeyword("cat");
    expect(service.check({ authorId: "u1", content: "my CAT naps" }).allowed).toBe(false);
    expect(service.check({ authorId: "u2", content: "concatenate" }).allowed).toBe(true);
    expect(service.check({ authorId: "u3", content: "catfish" }).allowed).toBe(true);
    expect(service.check({ authorId: "u4", content: "a cat!" }).allowed).toBe(false);
    expect(service.check({ authorId: "u5", content: "(cat)" }).allowed).toBe(false);
  });

  it("normalizes keywords (trim/lowercase) and reports the normalized match", () => {
    const service = new ContentAdmissionService();
    service.addKeyword("  SPAM ");
    const result = service.check({ authorId: "u1", content: "this is SpAm" });
    expect(result.matchedKeyword).toBe("spam");
  });

  it("adds exactly one strike per rejected check even with several keywords", () => {
    const service = new ContentAdmissionService();
    service.addKeyword("spam");
    service.addKeyword("scam");
    const result = service.check({ authorId: "u1", content: "spam and scam everywhere" });
    expect(result.allowed).toBe(false);
    expect(result.strikes).toBe(1);
    expect(service.getStrikes("u1")).toBe(1);
  });

  it("supports removing keywords", () => {
    const service = new ContentAdmissionService();
    service.addKeyword("spam");
    expect(service.removeKeyword("SPAM")).toBe(true);
    expect(service.removeKeyword("spam")).toBe(false);
    expect(service.check({ authorId: "u1", content: "spam" }).allowed).toBe(true);
  });
});

describe("strikes and blocking", () => {
  it("blocks the user once the strike threshold is reached", () => {
    const service = new ContentAdmissionService({ strikeThreshold: 2 });
    service.addKeyword("bad");

    const first = service.check({ authorId: "u1", content: "bad idea" });
    expect(first).toMatchObject({ allowed: false, reason: "blocked_keyword", strikes: 1 });
    expect(service.isBlocked("u1")).toBe(false);

    const second = service.check({ authorId: "u1", content: "bad again" });
    expect(second).toMatchObject({ allowed: false, reason: "strike_limit", strikes: 2 });
    expect(service.isBlocked("u1")).toBe(true);

    // Even clean content is now rejected as a blocked user, without new strikes.
    const third = service.check({ authorId: "u1", content: "perfectly fine" });
    expect(third).toMatchObject({ allowed: false, reason: "blocked_user", strikes: 2 });
    expect(service.getStrikes("u1")).toBe(2);
  });

  it("explicit blockUser rejects everything; unblockUser clears block and strikes", () => {
    const service = new ContentAdmissionService();
    service.addKeyword("bad");
    service.check({ authorId: "u1", content: "bad" });
    service.blockUser("u1");
    expect(service.isBlocked("u1")).toBe(true);
    expect(service.check({ authorId: "u1", content: "hello" }).reason).toBe("blocked_user");

    expect(service.unblockUser("u1")).toBe(true);
    expect(service.unblockUser("u1")).toBe(false);
    expect(service.isBlocked("u1")).toBe(false);
    expect(service.getStrikes("u1")).toBe(0);
    expect(service.check({ authorId: "u1", content: "hello" }).allowed).toBe(true);
  });

  it("keeps strikes independent per user and is safe under interleaved checks", () => {
    const service = new ContentAdmissionService({ strikeThreshold: 3 });
    service.addKeyword("bad");
    for (let i = 0; i < 10; i += 1) {
      service.check({ authorId: "u1", content: "bad" });
      service.check({ authorId: "u2", content: "bad" });
    }
    expect(service.getStrikes("u1")).toBe(3);
    expect(service.getStrikes("u2")).toBe(3);
    expect(service.getStrikes("u3")).toBe(0);
  });
});

describe("validation", () => {
  it("rejects a bad strike threshold", () => {
    expect(() => new ContentAdmissionService({ strikeThreshold: 0 })).toThrow(RangeError);
    expect(() => new ContentAdmissionService({ strikeThreshold: -1 })).toThrow(RangeError);
    expect(() => new ContentAdmissionService({ strikeThreshold: 1.5 })).toThrow(RangeError);
  });

  it("validates keywords and authors", () => {
    const service = new ContentAdmissionService();
    expect(() => service.addKeyword("")).toThrow(RangeError);
    expect(() => service.addKeyword("two words")).toThrow(RangeError);
    expect(() => service.addKeyword(42 as never)).toThrow(TypeError);
    expect(() => service.check({ authorId: "", content: "x" })).toThrow(TypeError);
    expect(() => service.check({ authorId: "u1", content: 42 as never })).toThrow(TypeError);
    expect(() => service.blockUser(" ")).toThrow(TypeError);
  });
});

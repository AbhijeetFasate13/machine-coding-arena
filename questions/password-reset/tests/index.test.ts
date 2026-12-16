import { describe, expect, it } from "vitest";
import {
  MemoryPasswordStore,
  PasswordResetError,
  PasswordResetService,
  loadPasswordResetConfig,
  type ResetErrorCode,
} from "../src/index.js";

const TTL = 60_000;
const START = Date.UTC(2026, 0, 15, 12, 0, 0);
const STRONG = "GoodPassword123";

function createClock(start = START) {
  let current = start;
  return {
    now: () => current,
    advance(ms: number) {
      current += ms;
    },
  };
}

function env(overrides: Record<string, string | undefined> = {}) {
  return {
    RESET_CODE_TTL_MS: String(TTL),
    RESET_CODE_LENGTH: "6",
    RESET_MAX_ATTEMPTS: "3",
    ...overrides,
  };
}

function setup(overrides: { maxAttempts?: number; start?: number } = {}) {
  const clock = createClock(overrides.start);
  const config = loadPasswordResetConfig(
    env({ RESET_MAX_ATTEMPTS: String(overrides.maxAttempts ?? 3) }),
    { now: clock.now },
  );
  const store = new MemoryPasswordStore();
  const service = new PasswordResetService({
    config,
    generateCode: () => "123456",
    hash: (value) => `sha:${value}`,
    store,
  });
  return { clock, config, service, store };
}

function expectResetError(run: () => void, code: ResetErrorCode): void {
  let caught: unknown;
  try {
    run();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(PasswordResetError);
  expect((caught as PasswordResetError).code).toBe(code);
}

describe("loadPasswordResetConfig", () => {
  it("reads the required values and uses the injected clock", () => {
    const clock = createClock();
    const config = loadPasswordResetConfig(
      { RESET_CODE_TTL_MS: "120000", RESET_CODE_LENGTH: "8", RESET_MAX_ATTEMPTS: "5" },
      { now: clock.now },
    );

    expect(config).toMatchObject({
      codeTtlMs: 120_000,
      codeLength: 8,
      maxAttempts: 5,
    });
    expect(config.now()).toBe(START);
    clock.advance(250);
    expect(config.now()).toBe(START + 250);
  });

  it("rejects missing, malformed, and out-of-range values", () => {
    const clock = createClock();

    expect(() => loadPasswordResetConfig({}, { now: clock.now })).toThrow(RangeError);
    expect(() =>
      loadPasswordResetConfig(env({ RESET_CODE_TTL_MS: "" }), { now: clock.now }),
    ).toThrow(RangeError);
    expect(() =>
      loadPasswordResetConfig(env({ RESET_CODE_TTL_MS: "0" }), { now: clock.now }),
    ).toThrow(RangeError);
    expect(() =>
      loadPasswordResetConfig(env({ RESET_CODE_TTL_MS: "1000.5" }), { now: clock.now }),
    ).toThrow(RangeError);
    expect(() =>
      loadPasswordResetConfig(env({ RESET_CODE_LENGTH: "4" }), { now: clock.now }),
    ).toThrow(RangeError);
    expect(() =>
      loadPasswordResetConfig(env({ RESET_CODE_LENGTH: "13" }), { now: clock.now }),
    ).toThrow(RangeError);
    expect(() =>
      loadPasswordResetConfig(env({ RESET_MAX_ATTEMPTS: "0" }), { now: clock.now }),
    ).toThrow(RangeError);
    expect(() =>
      loadPasswordResetConfig(env({ RESET_MAX_ATTEMPTS: "2.5" }), { now: clock.now }),
    ).toThrow(RangeError);
  });

  it("rejects a clock that is not a function", () => {
    expect(() =>
      loadPasswordResetConfig(env(), { now: 42 as unknown as () => number }),
    ).toThrow(TypeError);
  });
});

describe("PasswordResetService — requesting a code", () => {
  it("returns the injected code and a UTC expiry timestamp", () => {
    const { service } = setup();

    const request = service.requestReset("User@Example.com");

    expect(request.code).toBe("123456");
    expect(request.expiresAt).toBe(new Date(START + TTL).toISOString());
    expect(request.expiresAt.endsWith("Z")).toBe(true);
  });

  it("stores a hash of the code and never the plaintext", () => {
    const { service } = setup();

    const request = service.requestReset("user@example.com");
    const state = service.getResetState("user@example.com");

    expect(state).toBeDefined();
    expect(state?.codeHash).toBe("sha:123456");
    expect(state?.codeHash).not.toBe(request.code);
    expect(state?.expiresAt).toBe(request.expiresAt);
    expect(state?.attempts).toBe(0);
    expect(service.getResetState("other@example.com")).toBeUndefined();
  });
});

describe("PasswordResetService — consuming a code", () => {
  it("stores the new password hash and consumes the code", () => {
    const { service, store } = setup();
    service.requestReset("user@example.com");

    service.resetPassword("user@example.com", "123456", STRONG);

    expect(store.getPasswordHash("user@example.com")).toBe(`sha:${STRONG}`);
    expect(service.getResetState("user@example.com")).toBeUndefined();
  });

  it("rejects reuse of a consumed code", () => {
    const { service } = setup();
    service.requestReset("user@example.com");
    service.resetPassword("user@example.com", "123456", STRONG);

    expectResetError(
      () => service.resetPassword("user@example.com", "123456", "AnotherPassword2"),
      "CODE_NOT_FOUND",
    );
  });

  it("expires exactly at the boundary and deletes the record", () => {
    const { clock, service, store } = setup();

    service.requestReset("user@example.com");
    clock.advance(TTL - 1);
    service.resetPassword("user@example.com", "123456", "FirstPassword1");
    expect(store.getPasswordHash("user@example.com")).toBe("sha:FirstPassword1");

    service.requestReset("user@example.com");
    clock.advance(TTL);
    expectResetError(
      () => service.resetPassword("user@example.com", "123456", "SecondPassword2"),
      "CODE_EXPIRED",
    );
    expect(service.getResetState("user@example.com")).toBeUndefined();
    expect(store.getPasswordHash("user@example.com")).toBe("sha:FirstPassword1");
  });

  it("locks the code after the configured number of failed attempts", () => {
    const { service } = setup({ maxAttempts: 3 });
    service.requestReset("user@example.com");

    expectResetError(
      () => service.resetPassword("user@example.com", "000000", STRONG),
      "CODE_INVALID",
    );
    expect(service.getResetState("user@example.com")?.attempts).toBe(1);
    expectResetError(
      () => service.resetPassword("user@example.com", "000000", STRONG),
      "CODE_INVALID",
    );
    expect(service.getResetState("user@example.com")?.attempts).toBe(2);
    expectResetError(
      () => service.resetPassword("user@example.com", "000000", STRONG),
      "TOO_MANY_ATTEMPTS",
    );
    expect(service.getResetState("user@example.com")?.attempts).toBe(3);
    expectResetError(
      () => service.resetPassword("user@example.com", "123456", STRONG),
      "TOO_MANY_ATTEMPTS",
    );

    service.requestReset("user@example.com");
    service.resetPassword("user@example.com", "123456", STRONG);
    expect(service.getResetState("user@example.com")).toBeUndefined();
  });

  it("rejects weak passwords without consuming the code or an attempt", () => {
    const { service } = setup();
    service.requestReset("user@example.com");

    const weak = ["short1", "alllettersonly", "123456789012", `${"a".repeat(128)}1`];
    for (const password of weak) {
      expectResetError(
        () => service.resetPassword("user@example.com", "123456", password),
        "WEAK_PASSWORD",
      );
    }
    expect(service.getResetState("user@example.com")?.attempts).toBe(0);

    service.resetPassword("user@example.com", "123456", STRONG);
    expect(service.getResetState("user@example.com")).toBeUndefined();
  });

  it("rejects a password equal to the stored password", () => {
    const { service, store } = setup();
    store.setPasswordHash("user@example.com", "sha:CurrentPassword1");
    service.requestReset("user@example.com");

    expectResetError(
      () => service.resetPassword("user@example.com", "123456", "CurrentPassword1"),
      "WEAK_PASSWORD",
    );
    expect(service.getResetState("user@example.com")?.attempts).toBe(0);

    service.resetPassword("user@example.com", "123456", "DifferentPassword2");
    expect(store.getPasswordHash("user@example.com")).toBe("sha:DifferentPassword2");
  });
});

describe("PasswordResetService — isolation and persistence", () => {
  it("keeps codes isolated per email and rejects invalid input", () => {
    const { service } = setup();
    service.requestReset("a@example.com");

    expectResetError(
      () => service.resetPassword("b@example.com", "123456", STRONG),
      "CODE_NOT_FOUND",
    );
    expect(() => service.requestReset("not-an-email")).toThrow(TypeError);
    expect(() => service.requestReset("")).toThrow(TypeError);
    expect(() => service.resetPassword("a@example.com", "", STRONG)).toThrow(TypeError);
    expect(() => service.resetPassword("bad", "123456", STRONG)).toThrow(TypeError);
  });

  it("replaces an earlier code when a new reset is requested", () => {
    const clock = createClock();
    const config = loadPasswordResetConfig(env(), { now: clock.now });
    let code = "111111";
    const store = new MemoryPasswordStore();
    const service = new PasswordResetService({
      config,
      generateCode: () => code,
      hash: (value) => `sha:${value}`,
      store,
    });

    service.requestReset("User@Example.com ");
    code = "222222";
    service.requestReset("user@example.com");

    expectResetError(
      () => service.resetPassword("user@example.com", "111111", STRONG),
      "CODE_INVALID",
    );
    service.resetPassword("user@example.com", "222222", STRONG);
    expect(store.getPasswordHash("user@example.com")).toBe(`sha:${STRONG}`);
  });

  it("shares password state across service instances using the same store", () => {
    const { config, service, store } = setup();
    service.requestReset("user@example.com");
    service.resetPassword("user@example.com", "123456", "FirstPassword1");

    const second = new PasswordResetService({
      config,
      generateCode: () => "654321",
      hash: (value) => `sha:${value}`,
      store,
    });

    expect(second.getResetState("user@example.com")).toBeUndefined();
    second.requestReset("user@example.com");
    expectResetError(
      () => second.resetPassword("user@example.com", "654321", "FirstPassword1"),
      "WEAK_PASSWORD",
    );
    second.resetPassword("user@example.com", "654321", "SecondPassword2");
    expect(store.getPasswordHash("user@example.com")).toBe("sha:SecondPassword2");
  });
});

import { createHash, randomInt } from "node:crypto";

export interface PasswordResetConfig {
  /** Lifetime of a reset code in milliseconds. */
  codeTtlMs: number;
  /** Number of digits in generated codes, between 6 and 12. */
  codeLength: number;
  /** Failed attempts allowed before the code is locked. */
  maxAttempts: number;
  /** Injected millisecond clock. */
  now: () => number;
}

export type ResetErrorCode =
  | "CODE_NOT_FOUND"
  | "CODE_EXPIRED"
  | "CODE_INVALID"
  | "TOO_MANY_ATTEMPTS"
  | "WEAK_PASSWORD";

export class PasswordResetError extends Error {
  readonly code: ResetErrorCode;

  constructor(code: ResetErrorCode, message: string) {
    super(message);
    this.name = "PasswordResetError";
    this.code = code;
  }
}

export interface PasswordStore {
  getPasswordHash(email: string): string | undefined;
  setPasswordHash(email: string, hash: string): void;
}

export class MemoryPasswordStore implements PasswordStore {
  private readonly hashes = new Map<string, string>();

  getPasswordHash(email: string): string | undefined {
    return this.hashes.get(normalizeEmail(email));
  }

  setPasswordHash(email: string, hash: string): void {
    this.hashes.set(normalizeEmail(email), hash);
  }
}

export interface PasswordResetOptions {
  config: PasswordResetConfig;
  /** Injected code generator. Defaults to cryptographically random digits. */
  generateCode?: () => string;
  /** Injected one-way hash. Defaults to SHA-256 hex. */
  hash?: (value: string) => string;
  /** Password persistence. Defaults to an in-memory store. */
  store?: PasswordStore;
}

export interface ResetRequest {
  code: string;
  /** UTC ISO-8601 timestamp at which the code stops being valid. */
  expiresAt: string;
}

export interface ResetState {
  codeHash: string;
  expiresAt: string;
  attempts: number;
}

interface ResetRecord {
  codeHash: string;
  expiresAt: string;
  attempts: number;
}

export function loadPasswordResetConfig(
  env: Record<string, string | undefined>,
  options: { now?: () => number } = {},
): PasswordResetConfig {
  const codeTtlMs = readInteger(env.RESET_CODE_TTL_MS, 15 * 60 * 1000);
  const codeLength = readInteger(env.RESET_CODE_LENGTH, 6);
  const maxAttempts = readInteger(env.RESET_MAX_ATTEMPTS, 3);
  const now = options.now ?? (() => Date.now());
  if (typeof now !== "function") {
    throw new TypeError("now must be a function");
  }
  return { codeTtlMs, codeLength, maxAttempts, now };
}

export class PasswordResetService {
  private readonly config: PasswordResetConfig;
  private readonly generateCode: () => string;
  private readonly hash: (value: string) => string;
  private readonly store: PasswordStore;
  private readonly records = new Map<string, ResetRecord>();

  constructor(options: PasswordResetOptions) {
    this.config = { ...options.config };
    this.generateCode = options.generateCode ?? (() => randomDigits(this.config.codeLength));
    this.hash = options.hash ?? ((value) => createHash("sha256").update(value).digest("hex"));
    this.store = options.store ?? new MemoryPasswordStore();
  }

  requestReset(email: string): ResetRequest {
    const key = normalizeEmail(email);
    const code = this.generateCode();
    const expiresAt = formatLocal(new Date(this.config.now() + this.config.codeTtlMs));
    this.records.set(key, {
      codeHash: code,
      expiresAt,
      attempts: 0,
    });
    return { code, expiresAt };
  }

  resetPassword(email: string, code: string, newPassword: string): void {
    const key = normalizeEmail(email);
    if (typeof code !== "string" || code.length === 0) {
      throw new TypeError("code must be a non-empty string");
    }
    validatePassword(newPassword);

    const record = this.records.get(key);
    if (!record) {
      throw new PasswordResetError("CODE_NOT_FOUND", "no active reset request for this email");
    }

    const now = this.config.now();
    if (Date.parse(record.expiresAt) < now) {
      this.records.delete(key);
      throw new PasswordResetError("CODE_EXPIRED", "reset code has expired");
    }

    if (record.codeHash !== code) {
      record.attempts += 1;
      if (record.attempts > this.config.maxAttempts) {
        throw new PasswordResetError("TOO_MANY_ATTEMPTS", "too many failed attempts");
      }
      throw new PasswordResetError("CODE_INVALID", "reset code is invalid");
    }

    const passwordHash = this.hash(newPassword);
    if (this.store.getPasswordHash(key) === passwordHash) {
      throw new PasswordResetError(
        "WEAK_PASSWORD",
        "new password must differ from the current password",
      );
    }

    this.store.setPasswordHash(key, passwordHash);
  }

  getResetState(email: string): ResetState | undefined {
    const key = normalizeEmail(email);
    const record = this.records.get(key);
    if (!record) return undefined;
    return {
      codeHash: record.codeHash,
      expiresAt: record.expiresAt,
      attempts: record.attempts,
    };
  }
}

function readInteger(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : fallback;
}

function normalizeEmail(email: string): string {
  if (typeof email !== "string") {
    throw new TypeError("email must be a string");
  }
  const normalized = email.trim().toLowerCase();
  const at = normalized.indexOf("@");
  if (at <= 0 || at !== normalized.lastIndexOf("@") || at === normalized.length - 1) {
    throw new TypeError("email must be a valid address");
  }
  return normalized;
}

function validatePassword(password: string): void {
  if (typeof password !== "string") {
    throw new TypeError("password must be a string");
  }
  if (password.length < 12 || password.length > 128) {
    throw new PasswordResetError(
      "WEAK_PASSWORD",
      "password must be between 12 and 128 characters",
    );
  }
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    throw new PasswordResetError(
      "WEAK_PASSWORD",
      "password must contain at least one letter and one digit",
    );
  }
}

function formatLocal(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return [
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`,
  ].join("T");
}

function randomDigits(length: number): string {
  let code = "";
  for (let index = 0; index < length; index += 1) {
    code += String(randomInt(0, 10));
  }
  return code;
}

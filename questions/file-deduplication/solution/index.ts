import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";

export interface DuplicateGroup {
  hash: string;
  size: number;
  files: string[];
}

export interface FileError {
  path: string;
  code: string;
  message: string;
}

export interface DeduplicationReport {
  scanned: number;
  groups: DuplicateGroup[];
  errors: FileError[];
  skippedSymlinks: number;
  duplicateBytes: number;
}

export interface FileDeduplicatorOptions {
  concurrency?: number;
  hashFile?: (absolutePath: string) => Promise<string>;
}

interface Candidate {
  rel: string;
  abs: string;
  size: number;
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function errorInfo(error: unknown, rel: string): FileError {
  const err = error as { code?: unknown; message?: unknown };
  return {
    path: rel,
    code: typeof err?.code === "string" ? err.code : "UNKNOWN",
    message: typeof err?.message === "string" ? err.message : String(error),
  };
}

async function sha256File(absolutePath: string): Promise<string> {
  const hash = createHash("sha256");
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(absolutePath);
    stream.on("data", (chunk) => hash.update(chunk as Buffer));
    stream.on("error", reject);
    stream.on("end", () => resolve());
  });
  return hash.digest("hex");
}

export async function findDuplicates(
  root: string,
  options: FileDeduplicatorOptions = {},
): Promise<DeduplicationReport> {
  if (typeof root !== "string" || root.trim().length === 0) {
    throw new TypeError("root must be a non-empty string");
  }
  const concurrency = options.concurrency ?? 4;
  if (!Number.isInteger(concurrency) || concurrency <= 0) {
    throw new RangeError("concurrency must be a positive integer");
  }
  const hashFile = options.hashFile ?? sha256File;
  const resolvedRoot = path.resolve(root);

  const errors: FileError[] = [];
  const candidates: Candidate[] = [];
  let scanned = 0;
  let skippedSymlinks = 0;

  async function walk(dirAbs: string, dirRel: string, isRoot: boolean): Promise<void> {
    let entries;
    try {
      entries = await readdir(dirAbs, { withFileTypes: true });
    } catch (error) {
      if (isRoot) throw error;
      errors.push(errorInfo(error, dirRel));
      return;
    }
    entries.sort((a, b) => compare(a.name, b.name));
    for (const entry of entries) {
      const abs = path.join(dirAbs, entry.name);
      const rel = dirRel ? `${dirRel}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) {
        skippedSymlinks += 1;
        continue;
      }
      if (entry.isDirectory()) {
        await walk(abs, rel, false);
        continue;
      }
      if (!entry.isFile()) continue;
      scanned += 1;
      try {
        const info = await stat(abs);
        candidates.push({ rel, abs, size: info.size });
      } catch (error) {
        errors.push(errorInfo(error, rel));
      }
    }
  }

  await walk(resolvedRoot, "", true);

  // Bucket by size; only shared sizes need hashing.
  const bySize = new Map<number, Candidate[]>();
  for (const candidate of candidates) {
    const bucket = bySize.get(candidate.size) ?? [];
    bucket.push(candidate);
    bySize.set(candidate.size, bucket);
  }
  const toHash = [...bySize.values()].filter((bucket) => bucket.length >= 2).flat();

  const hashes = new Map<string, string>();
  let cursor = 0;
  async function worker(): Promise<void> {
    while (cursor < toHash.length) {
      const candidate = toHash[cursor++]!;
      try {
        const hash = await hashFile(candidate.abs);
        if (typeof hash !== "string" || hash.length === 0) {
          errors.push({
            path: candidate.rel,
            code: "UNKNOWN",
            message: "hashFile must return a non-empty string",
          });
          continue;
        }
        hashes.set(candidate.rel, hash);
      } catch (error) {
        errors.push(errorInfo(error, candidate.rel));
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, Math.max(toHash.length, 1)) }, () => worker()),
  );

  // Group by size+hash, then partition by exact bytes.
  const byHashKey = new Map<string, Candidate[]>();
  for (const candidate of toHash) {
    const hash = hashes.get(candidate.rel);
    if (hash === undefined) continue;
    const key = `${candidate.size}:${hash}`;
    const bucket = byHashKey.get(key) ?? [];
    bucket.push(candidate);
    byHashKey.set(key, bucket);
  }

  const groups: DuplicateGroup[] = [];
  let duplicateBytes = 0;

  for (const bucket of byHashKey.values()) {
    const classes: { rep: Buffer; files: Candidate[] }[] = [];
    for (const candidate of bucket) {
      let content: Buffer;
      try {
        content = await readFile(candidate.abs);
      } catch (error) {
        errors.push(errorInfo(error, candidate.rel));
        continue;
      }
      const existing = classes.find((entry) => entry.rep.equals(content));
      if (existing) existing.files.push(candidate);
      else classes.push({ rep: content, files: [candidate] });
    }
    for (const cls of classes) {
      if (cls.files.length < 2) continue;
      const files = cls.files.map((f) => f.rel).sort(compare);
      const hash = hashes.get(files[0]!)!;
      groups.push({ hash, size: cls.files[0]!.size, files });
      duplicateBytes += cls.files[0]!.size * (cls.files.length - 1);
    }
  }

  groups.sort((a, b) => compare(a.files[0]!, b.files[0]!));
  errors.sort((a, b) => compare(a.path, b.path) || compare(a.code, b.code));

  return { scanned, groups, errors, skippedSymlinks, duplicateBytes };
}

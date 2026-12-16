import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { findDuplicates } from "../src/index.js";

const dirs: string[] = [];

async function tree(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "mc-dedup-"));
  dirs.push(root);
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    await mkdir(path.dirname(abs), { recursive: true });
    await writeFile(abs, content);
  }
  return root;
}

afterEach(async () => {
  while (dirs.length) {
    const dir = dirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe("findDuplicates", () => {
  it("finds identical files across nested directories", async () => {
    const root = await tree({
      "a.txt": "hello",
      "sub/copy.txt": "hello",
      "unique.txt": "different",
    });
    const report = await findDuplicates(root);
    expect(report.scanned).toBe(3);
    expect(report.errors).toEqual([]);
    expect(report.groups).toHaveLength(1);
    expect(report.groups[0]!.files).toEqual(["a.txt", "sub/copy.txt"]);
    expect(report.groups[0]!.size).toBe(5);
    expect(report.groups[0]!.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(report.duplicateBytes).toBe(5);
  });

  it("includes hidden files and hidden directories", async () => {
    const root = await tree({ ".hidden": "x", ".secret/a.txt": "x" });
    const report = await findDuplicates(root);
    expect(report.groups[0]!.files).toEqual([".hidden", ".secret/a.txt"]);
  });

  it("does not group same-size files with different bytes", async () => {
    const root = await tree({ "a.txt": "alpha", "b.txt": "beta!" });
    const report = await findDuplicates(root);
    expect(report.groups).toEqual([]);
    expect(report.duplicateBytes).toBe(0);
  });

  it("partitions colliding hashes by exact byte comparison", async () => {
    const root = await tree({ "a.txt": "alpha", "b.txt": "beta!", "c.txt": "alpha" });
    const report = await findDuplicates(root, { hashFile: async () => "same-hash" });
    expect(report.groups).toHaveLength(1);
    expect(report.groups[0]).toMatchObject({ hash: "same-hash", size: 5, files: ["a.txt", "c.txt"] });
  });

  it("treats empty files as a group with zero reclaimable bytes", async () => {
    const root = await tree({ "a.bin": "", "b.bin": "", "c.bin": "x" });
    const report = await findDuplicates(root);
    expect(report.groups).toEqual([
      expect.objectContaining({ size: 0, files: ["a.bin", "b.bin"] }),
    ]);
    expect(report.duplicateBytes).toBe(0);
  });

  it("skips symlinks to files and directories without following them", async () => {
    const root = await tree({ "real/a.txt": "hello", "real/b.txt": "hello" });
    await symlink(path.join(root, "real/a.txt"), path.join(root, "link.txt"));
    await symlink(path.join(root, "real"), path.join(root, "linkdir"), "dir");
    const report = await findDuplicates(root);
    expect(report.skippedSymlinks).toBe(2);
    expect(report.scanned).toBe(2);
    expect(report.groups[0]!.files).toEqual(["real/a.txt", "real/b.txt"]);
  });

  it("isolates per-file hash failures as errors and continues", async () => {
    const root = await tree({ "a.txt": "hello", "b.txt": "hello", "c.txt": "hello" });
    const report = await findDuplicates(root, {
      hashFile: async (abs) => {
        if (abs.endsWith("b.txt")) {
          const error = new Error("permission denied") as Error & { code: string };
          error.code = "EACCES";
          throw error;
        }
        return "h";
      },
    });
    expect(report.scanned).toBe(3);
    expect(report.groups[0]!.files).toEqual(["a.txt", "c.txt"]);
    expect(report.errors).toEqual([
      expect.objectContaining({ path: "b.txt", code: "EACCES" }),
    ]);
  });

  it("bounds concurrent hashing operations", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 12; i += 1) files[`f${i}.txt`] = "same-content";
    const root = await tree(files);

    let active = 0;
    let maxActive = 0;
    const report = await findDuplicates(root, {
      concurrency: 3,
      hashFile: async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolve) => setTimeout(resolve, 5));
        active -= 1;
        return "h";
      },
    });
    expect(maxActive).toBeLessThanOrEqual(3);
    expect(maxActive).toBeGreaterThan(1);
    expect(report.groups[0]!.files).toHaveLength(12);
  });

  it("validates concurrency and a missing root", async () => {
    const root = await tree({ "a.txt": "x" });
    await expect(findDuplicates(root, { concurrency: 0 })).rejects.toThrow(RangeError);
    await expect(findDuplicates(root, { concurrency: 1.5 })).rejects.toThrow(RangeError);
    await expect(findDuplicates(path.join(root, "missing"))).rejects.toThrow(
      expect.objectContaining({ code: "ENOENT" }),
    );
    await expect(findDuplicates("")).rejects.toThrow(TypeError);
  });

  it("sorts groups and files deterministically", async () => {
    const root = await tree({
      "z/2.txt": "second",
      "z/1.txt": "second",
      "a/2.txt": "first!",
      "a/1.txt": "first!",
    });
    const report = await findDuplicates(root);
    expect(report.groups.map((g) => g.files)).toEqual([
      ["a/1.txt", "a/2.txt"],
      ["z/1.txt", "z/2.txt"],
    ]);
  });

  it("never modifies the scanned files", async () => {
    const root = await tree({ "a.txt": "hello", "b.txt": "hello" });
    await findDuplicates(root);
    const { readFile } = await import("node:fs/promises");
    expect(await readFile(path.join(root, "a.txt"), "utf8")).toBe("hello");
    expect(await readFile(path.join(root, "b.txt"), "utf8")).toBe("hello");
  });
});

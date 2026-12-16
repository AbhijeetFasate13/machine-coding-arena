# File Deduplication

**Medium · 60 minutes · Build · File I/O, Hashing, Memory Management, Concurrency**

A backup service stores millions of files and keeps discovering the same bytes
under different names. Before it can reclaim space it needs a trustworthy
inventory: which files are byte-for-byte identical, which files could not be
read, and how much space a safe cleanup would recover. A false positive here
means deleting the only copy of a document, so a hash match alone is never
enough.

## What you are building

Implement `findDuplicates(root, options?)` in `src/index.ts`. It walks a
directory tree, hashes every regular file, groups candidates by size and hash,
and confirms every group by comparing the actual bytes. The scan is read-only:
it reports duplicates and never deletes or rewrites anything.

The interesting constraints are collision safety, bounded concurrency, and
failure isolation. One unreadable file must not abort the scan, and a SHA-256
collision (or a deliberately broken injected hasher) must not merge two
different files into one duplicate group.

## Public API

```ts
export interface DuplicateGroup {
  /** Hash reported for this group. SHA-256 hex by default. */
  hash: string;
  /** Exact size in bytes shared by every file in the group. */
  size: number;
  /** Relative POSIX paths, sorted ascending. At least two entries. */
  files: string[];
}

export interface FileError {
  /** Relative POSIX path of the file or directory that failed. */
  path: string;
  /** Node error code such as "EACCES" or "ENOENT", or "UNKNOWN". */
  code: string;
  message: string;
}

export interface DeduplicationReport {
  /** Number of regular files discovered, including files that later failed. */
  scanned: number;
  /** Duplicate groups, sorted by their first path. */
  groups: DuplicateGroup[];
  /** Per-file and per-directory failures, sorted by path then code. */
  errors: FileError[];
  /** Number of symlinks encountered and skipped. */
  skippedSymlinks: number;
  /** Sum of `size * (files.length - 1)` over all groups. */
  duplicateBytes: number;
}

export interface FileDeduplicatorOptions {
  /** Maximum concurrent stat/hash operations. Defaults to 4. */
  concurrency?: number;
  /**
   * Hash seam used by tests. Receives an absolute path and resolves to the
   * group hash. Defaults to streamed SHA-256. Exact-byte comparison always
   * uses the real file contents.
   */
  hashFile?: (absolutePath: string) => Promise<string>;
}

export function findDuplicates(
  root: string,
  options?: FileDeduplicatorOptions,
): Promise<DeduplicationReport>;
```

## Requirements

### Scanning

- `root` must be a non-empty string. Resolve it with `path.resolve`; a missing
  root or a root that is not a directory rejects with the filesystem error.
- Walk recursively. Include hidden files and files in hidden directories.
- Report paths relative to the root using `/` separators, never absolute paths.
- Sort directory entries by name while walking, then sort the final output as
  described below, so output does not depend on filesystem iteration order.
- **Skip every symlink**, whether it points to a file or a directory. Never
  follow it, even when the target is inside the root. Increment
  `skippedSymlinks` once per symlink entry. Other non-regular entries (sockets,
  FIFOs) are ignored and not counted.
- If a subdirectory cannot be read, record a `FileError` with that directory's
  relative path and continue scanning the rest of the tree. A failure to read
  the root itself rejects the whole call.

### Hashing and comparison

- The default hasher is streamed SHA-256 (`createHash("sha256")`) and returns
  lowercase hex. Do not load whole files into memory just to hash them.
- Hash candidates are keyed by `size` and `hash`. Two files with different
  sizes are never compared.
- **Confirm every hash match with an exact byte comparison.** If several files
  share a hash, partition them into content classes: files are duplicates only
  when their bytes are identical. Different contents with the same hash must
  produce separate groups (or no group when a class has one file).
- Empty files are valid. Two empty files form a group with `size: 0`; they add
  `0` to `duplicateBytes`.
- When `options.hashFile` is supplied, use it instead of SHA-256. It receives
  the absolute path and may return any non-empty string. It must still be
  followed by exact-byte comparison, because a colliding hash is exactly what
  the seam is used to simulate.

### Concurrency

- `options.concurrency` defaults to `4` and must be a positive integer;
  otherwise reject with `RangeError`.
- At most `concurrency` stat/hash operations may be in flight at once. Use a
  bounded worker pool, not `Promise.all` over every file.
- Exact-byte comparisons happen after hashing and may run sequentially.

### Errors and output

- A failure to stat, hash, or compare an individual file becomes a `FileError`
  and excludes that file from every group. Other files continue normally.
- `code` is the Node error code when the thrown value has a string `code`
  property, otherwise `"UNKNOWN"`.
- `scanned` counts every regular file discovered, including files that later
  produced an error.
- `duplicateBytes` is the number of bytes a deduplicating cleanup could
  reclaim: for a group of `k` identical files of size `s`, that is
  `s * (k - 1)`. It is `0` for empty-file groups.
- Sort files inside a group ascending by path. Sort groups ascending by their
  first (smallest) path. Sort errors by path, then by code. Use plain UTF-16
  code-unit comparison (`<` / `>`), not `localeCompare`.
- Never delete, truncate, rename, or modify a file. The function only reads.

## Examples

```ts
const report = await findDuplicates("/data/backups", { concurrency: 8 });

report.groups;
// [
//   {
//     hash: "9f86d081884c7d659a2feaa0c55ad015...",
//     size: 4,
//     files: ["2024/a.txt", "2025/copy-of-a.txt"],
//   },
// ]
```

```ts
// A broken hasher returns the same value for every file.
const report = await findDuplicates(root, {
  hashFile: async () => "same-hash",
});

// "alpha" and "beta!" have the same size but different bytes.
// Only the two files whose bytes match appear in a group.
report.groups[0].files; // ["a.txt", "c.txt"]
```

## Constraints

- Node standard library only; no new dependencies.
- Read-only scan. No deletion, no writes.
- Deterministic output for the same tree: no absolute paths, no locale sorting.
- Tests inject `hashFile` to simulate collisions and hash failures.

## Running the tests

```bash
mc test file-deduplication
```

Reference solution: `mc test file-deduplication --solution`.

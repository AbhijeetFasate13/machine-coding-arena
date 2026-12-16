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
  /** Hash seam. Defaults to streamed SHA-256. */
  hashFile?: (absolutePath: string) => Promise<string>;
}

export async function findDuplicates(
  _root: string,
  _options: FileDeduplicatorOptions = {},
): Promise<DeduplicationReport> {
  throw new Error("Not implemented: findDuplicates");
}

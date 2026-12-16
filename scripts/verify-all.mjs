#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import path from "node:path";
import { ROOT } from "../lib/catalog.mjs";

const vitest = path.join(ROOT, "node_modules", ".bin", "vitest");
const tsc = path.join(ROOT, "node_modules", ".bin", "tsc");

function run(label, command, args) {
  console.log("");
  console.log(`=== ${label} ===`);
  console.log("");
  const result = spawnSync(command, args, {
    cwd: ROOT,
    stdio: "inherit",
    env: { ...process.env, FORCE_COLOR: "0", CI: "true" },
  });
  return result.status === 0;
}

const checks = [
  run("Catalog and repository checks", vitest, ["run", "tests/meta.test.ts"]),
  run("Repository hygiene", process.execPath, ["scripts/check-format.mjs"]),
  run("README catalog table", process.execPath, ["scripts/sync-catalog.mjs", "--check"]),
  run("TypeScript", tsc, ["--noEmit"]),
  run("Reference solutions", process.execPath, ["scripts/verify-solutions.mjs"]),
  run("Starter failures", process.execPath, ["scripts/verify-starters.mjs"]),
];

console.log("");
if (checks.every(Boolean)) {
  console.log("Repository verified.");
} else {
  console.error("Verification failed. See the output above.");
  process.exitCode = 1;
}

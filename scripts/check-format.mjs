#!/usr/bin/env node
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { ROOT } from "../lib/catalog.mjs";

const ROOTS = ["questions", "tests", "scripts", "lib", "bin"];
const CODE = /\.(?:ts|tsx|mjs|js)$/;
const failures = [];

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      await walk(full);
    } else if (CODE.test(entry.name)) {
      const relative = path.relative(ROOT, full);
      const content = await readFile(full, "utf8");
      if (content.includes("\r\n")) failures.push(`${relative}: CRLF line endings`);
      if (!content.endsWith("\n")) failures.push(`${relative}: missing trailing newline`);
      if (/\b(?:it|test|describe)\.only\s*\(/.test(content)) {
        failures.push(`${relative}: focused test`);
      }
      if (/\/Users\/[^/\s]+/.test(content)) {
        failures.push(`${relative}: absolute user path`);
      }
    }
  }
}

for (const root of ROOTS) {
  await walk(path.join(ROOT, root));
}

if (failures.length > 0) {
  console.error("Repository hygiene check failed:\n");
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log("Repository hygiene check passed.");

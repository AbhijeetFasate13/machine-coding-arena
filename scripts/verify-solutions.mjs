#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { access, cp, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { ROOT, findQuestion, loadQuestions } from "../lib/catalog.mjs";

const args = process.argv.slice(2);
const keep = args.includes("--keep");
const requestedSlug = args.find((arg) => !arg.startsWith("--"));
const verifyRoot = path.join(ROOT, "questions", ".verify");
const vitest = path.join(ROOT, "node_modules", ".bin", "vitest");

const TEMP_CONFIG = `import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    pool: "forks",
    testTimeout: 15_000,
    hookTimeout: 15_000,
  },
});
`;

async function prepare(question) {
  const destination = path.join(verifyRoot, question.slug);
  await rm(destination, { recursive: true, force: true });
  await mkdir(destination, { recursive: true });

  await cp(question.directory, destination, {
    recursive: true,
    filter(source) {
      const relative = path.relative(question.directory, source);
      if (!relative) return true;
      if (relative === "solution" || relative === "src") return false;
      if (relative.startsWith(".src-backup-")) return false;
      return true;
    },
  });

  await cp(question.solutionPath, path.join(destination, "src"), {
    recursive: true,
  });
  await writeFile(path.join(destination, "vitest.config.ts"), TEMP_CONFIG);

  return destination;
}

async function runOne(question) {
  const destination = await prepare(question);
  const result = spawnSync(
    vitest,
    ["run", "--root", destination, "--config", "vitest.config.ts", "--reporter=dot"],
    {
      cwd: destination,
      encoding: "utf8",
      env: { ...process.env, FORCE_COLOR: "0", CI: "true" },
      maxBuffer: 20 * 1024 * 1024,
    },
  );

  if (result.error) {
    return { question, passed: false, output: result.error.message };
  }

  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  const passed = result.status === 0;
  if (!keep) {
    await rm(destination, { recursive: true, force: true });
  }
  return { question, passed, output, destination };
}

async function main() {
  const questions = await loadQuestions();
  const selected = requestedSlug
    ? [findQuestion(questions, requestedSlug)].filter(Boolean)
    : questions;

  if (requestedSlug && selected.length === 0) {
    console.error(`Unknown challenge "${requestedSlug}".`);
    process.exitCode = 1;
    return;
  }

  const missing = [];
  for (const question of selected) {
    try {
      await access(question.solutionPath);
    } catch {
      missing.push(question);
    }
  }
  if (missing.length > 0) {
    console.error(
      `Missing solution directories: ${missing.map((question) => question.slug).join(", ")}`,
    );
    process.exitCode = 1;
    return;
  }

  console.log("");
  console.log(`Verifying ${selected.length} reference solution${selected.length === 1 ? "" : "s"}...`);
  console.log("");

  const failures = [];
  for (const [index, question] of selected.entries()) {
    const label = `${String(index + 1).padStart(2)}/${selected.length} ${question.slug}`;
    process.stdout.write(`${label.padEnd(42)} `);
    const result = await runOne(question);
    if (result.passed) {
      console.log("PASS");
    } else {
      console.log("FAIL");
      failures.push(result);
    }
  }

  console.log("");
  if (failures.length === 0) {
    console.log(`All ${selected.length} reference solutions passed.`);
    return;
  }

  console.error(`${failures.length} reference solution${failures.length === 1 ? "" : "s"} failed:\n`);
  for (const failure of failures) {
    console.error(`--- ${failure.question.slug} ---`);
    console.error(failure.output.trim());
    if (keep && failure.destination) {
      console.error(`(kept at ${path.relative(ROOT, failure.destination)})`);
    }
    console.error("");
  }
  process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});

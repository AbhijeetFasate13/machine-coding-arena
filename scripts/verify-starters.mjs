#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import path from "node:path";
import { ROOT, findQuestion, loadQuestions } from "../lib/catalog.mjs";

const args = process.argv.slice(2);
const requestedSlug = args.find((arg) => !arg.startsWith("--"));
const vitest = path.join(ROOT, "node_modules", ".bin", "vitest");

const questions = await loadQuestions();
const selected = requestedSlug
  ? [findQuestion(questions, requestedSlug)].filter(Boolean)
  : questions;

if (requestedSlug && selected.length === 0) {
  console.error(`Unknown challenge "${requestedSlug}".`);
  process.exit(1);
}

console.log("");
console.log(`Checking ${selected.length} starter${selected.length === 1 ? "" : "s"} (each must fail)...`);
console.log("");

const unexpectedPasses = [];
const errors = [];

for (const [index, question] of selected.entries()) {
  const label = `${String(index + 1).padStart(2)}/${selected.length} ${question.slug}`;
  process.stdout.write(`${label.padEnd(42)} `);

  const result = spawnSync(
    vitest,
    ["run", path.join("questions", question.slug, "tests"), "--reporter=dot"],
    {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, FORCE_COLOR: "0", CI: "true" },
      maxBuffer: 20 * 1024 * 1024,
    },
  );

  if (result.error) {
    console.log("ERROR");
    errors.push({ question, output: result.error.message });
    continue;
  }

  if (result.status === 0) {
    console.log("UNEXPECTED PASS");
    unexpectedPasses.push(question);
    continue;
  }

  console.log("fails as expected");
}

if (unexpectedPasses.length > 0) {
  console.error("");
  console.error(
    `These starters already pass and need stronger tests or real TODO/bugs: ${unexpectedPasses
      .map((question) => question.slug)
      .join(", ")}`,
  );
}

if (errors.length > 0) {
  console.error("");
  for (const error of errors) {
    console.error(`--- ${error.question.slug} ---`);
    console.error(error.output.trim());
    console.error("");
  }
}

if (unexpectedPasses.length > 0 || errors.length > 0) {
  process.exitCode = 1;
} else {
  console.log("");
  console.log(`All ${selected.length} starters fail as expected.`);
}

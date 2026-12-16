#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { ROOT, loadQuestions } from "../lib/catalog.mjs";

const README_PATH = path.join(ROOT, "README.md");
const START = "<!-- CATALOG:START -->";
const END = "<!-- CATALOG:END -->";
const check = process.argv.includes("--check");

function escapePipes(value) {
  return String(value).replaceAll("|", "\\|");
}

const questions = await loadQuestions();
const rows = [
  "| # | Challenge | Level | Time | Mode | Tags |",
  "| ---: | --- | --- | ---: | --- | --- |",
  ...questions.map((question) => {
    const link = `[${escapePipes(question.title)}](questions/${question.slug}/README.md)`;
    const tags = escapePipes(question.tags.join(", "));
    return `| ${question.order} | ${link} | ${question.difficulty} | ${question.minutes} min | ${question.type} | ${tags} |`;
  }),
  "",
  `${questions.length} challenges. Generated from \`questions/*/question.json\`; run \`npm run catalog\` after adding or reordering a question.`,
];
const generated = `${START}\n${rows.join("\n")}\n${END}`;

const source = await readFile(README_PATH, "utf8");
const startIndex = source.indexOf(START);
const endIndex = source.indexOf(END);
if (startIndex === -1 || endIndex === -1 || endIndex < startIndex) {
  console.error(`README.md must contain ${START} and ${END} markers.`);
  process.exit(1);
}

const next = `${source.slice(0, startIndex)}${generated}${source.slice(endIndex + END.length)}`;

if (check) {
  if (next !== source) {
    console.error("README.md catalog table is out of date. Run `npm run catalog`.");
    process.exit(1);
  }
  console.log(`README catalog is up to date (${questions.length} challenges).`);
} else if (next === source) {
  console.log(`README catalog already up to date (${questions.length} challenges).`);
} else {
  await writeFile(README_PATH, next);
  console.log(`Updated README catalog (${questions.length} challenges).`);
}

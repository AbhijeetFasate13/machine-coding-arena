#!/usr/bin/env node
import { access, cp, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { QUESTIONS_DIR, ROOT, loadQuestions } from "../lib/catalog.mjs";

const [slug, title, difficulty = "Medium", minutes = "60", type = "build", tagList = "Backend,General"] =
  process.argv.slice(2);

function usage() {
  console.error(
    'Usage: npm run new -- <slug> "Title" [Easy|Medium|Hard] [minutes] [build|debug] [tag1,tag2]',
  );
  process.exit(1);
}

if (!slug || !title) usage();
if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
  console.error("Slug must be kebab-case, for example: my-new-question");
  process.exit(1);
}
if (!["Easy", "Medium", "Hard"].includes(difficulty)) usage();
if (!Number.isInteger(Number(minutes)) || Number(minutes) <= 0) usage();
if (!["build", "debug"].includes(type)) usage();

const tags = tagList
  .split(",")
  .map((tag) => tag.trim())
  .filter(Boolean);
if (tags.length < 2) {
  console.error("Provide at least two comma-separated tags.");
  process.exit(1);
}

const destination = path.join(QUESTIONS_DIR, slug);
try {
  await access(destination);
  console.error(`questions/${slug} already exists.`);
  process.exit(1);
} catch {
  // Expected: the directory should not exist yet.
}

const questions = await loadQuestions();
const order = questions.reduce((max, question) => Math.max(max, question.order), 0) + 1;
const template = path.join(ROOT, "templates", "question");

await cp(template, destination, { recursive: true });

const replacements = {
  __SLUG__: slug,
  __TITLE__: title,
  __DESCRIPTION__: "TODO: describe the challenge in one or two sentences.",
  __DIFFICULTY__: difficulty,
  __MINUTES__: String(Number(minutes)),
  __TYPE__: type,
  __TYPE_LABEL__: type === "debug" ? "Debug" : "Build",
  __ORDER__: String(order),
  __TAGS_JSON__: JSON.stringify(tags),
  __TAGS_TEXT__: tags.join(", "),
};

const files = [
  "question.json",
  "README.md",
  "src/index.ts",
  "tests/index.test.ts",
  "solution/index.ts",
];

for (const file of files) {
  const target = path.join(destination, file);
  let content = await readFile(target, "utf8");
  for (const [token, value] of Object.entries(replacements)) {
    content = content.replaceAll(token, value);
  }
  await writeFile(target, content);
}

console.log(`Created questions/${slug} (order ${order}).`);
console.log("");
console.log("Next:");
console.log(`  1. Write the brief:   questions/${slug}/README.md`);
console.log(`  2. Build the starter: questions/${slug}/src/index.ts`);
console.log(`  3. Add 10+ tests:     questions/${slug}/tests/index.test.ts`);
console.log(`  4. Finish the answer: questions/${slug}/solution/index.ts`);
console.log(`  5. Verify:            node scripts/verify-solutions.mjs ${slug}`);
console.log(`  6. Refresh catalog:   npm run catalog`);

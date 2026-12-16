import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
export const QUESTIONS_DIR = path.join(ROOT, "questions");

const DIFFICULTIES = new Set(["Easy", "Medium", "Hard"]);
const TYPES = new Set(["build", "debug"]);

/**
 * Load every question manifest from questions/<slug>/question.json.
 * Hidden directories (for example questions/.verify) are ignored.
 */
export async function loadQuestions() {
  let entries;
  try {
    entries = await readdir(QUESTIONS_DIR, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }

  const questions = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;

    const manifestPath = path.join(QUESTIONS_DIR, entry.name, "question.json");
    let manifest;
    try {
      manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    } catch (error) {
      throw new Error(
        `Could not read ${path.relative(ROOT, manifestPath)}: ${error.message}`,
      );
    }

    if (manifest.slug !== entry.name) {
      throw new Error(
        `${path.relative(ROOT, manifestPath)} has slug "${manifest.slug}" but lives in "${entry.name}"`,
      );
    }

    questions.push({
      ...manifest,
      directory: path.join(QUESTIONS_DIR, entry.name),
      readmePath: path.join(QUESTIONS_DIR, entry.name, "README.md"),
      srcPath: path.join(QUESTIONS_DIR, entry.name, "src"),
      testsPath: path.join(QUESTIONS_DIR, entry.name, "tests"),
      solutionPath: path.join(QUESTIONS_DIR, entry.name, "solution"),
    });
  }

  return questions.sort((a, b) => a.order - b.order);
}

export function findQuestion(questions, slug) {
  return questions.find((question) => question.slug === slug);
}

export function filterQuestions(
  questions,
  { difficulty, tag, type, solved } = {},
) {
  return questions.filter((question) => {
    if (difficulty && question.difficulty.toLowerCase() !== difficulty.toLowerCase()) {
      return false;
    }
    if (type && question.type !== type.toLowerCase()) return false;
    if (tag) {
      const needle = tag.toLowerCase();
      if (!question.tags.some((candidate) => candidate.toLowerCase().includes(needle))) {
        return false;
      }
    }
    if (solved === true && !question.solved) return false;
    if (solved === false && question.solved) return false;
    return true;
  });
}

export function validateQuestionManifest(question) {
  const errors = [];
  if (!question.slug || typeof question.slug !== "string") {
    errors.push("slug must be a non-empty string");
  }
  if (!question.title || typeof question.title !== "string") {
    errors.push("title must be a non-empty string");
  }
  if (!question.description || typeof question.description !== "string") {
    errors.push("description must be a non-empty string");
  }
  if (!DIFFICULTIES.has(question.difficulty)) {
    errors.push('difficulty must be "Easy", "Medium", or "Hard"');
  }
  if (!TYPES.has(question.type)) {
    errors.push('type must be "build" or "debug"');
  }
  if (!Number.isInteger(question.minutes) || question.minutes <= 0) {
    errors.push("minutes must be a positive integer");
  }
  if (!Number.isInteger(question.order) || question.order <= 0) {
    errors.push("order must be a positive integer");
  }
  if (!Array.isArray(question.tags) || question.tags.length < 2) {
    errors.push("tags must contain at least two entries");
  }
  return errors;
}

export function formatQuestionLine(question, { solved = false } = {}) {
  return [
    String(question.order).padStart(2, "0"),
    solved ? "done" : "    ",
    question.difficulty.padEnd(6),
    `${String(question.minutes).padStart(2)}m`,
    question.title,
    `[${question.tags.join(", ")}]`,
  ].join("  ");
}

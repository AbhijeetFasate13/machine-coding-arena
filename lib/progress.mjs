import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { ROOT } from "./catalog.mjs";

const PROGRESS_PATH = path.join(ROOT, ".mc-progress.json");

async function readProgressFile() {
  try {
    const parsed = JSON.parse(await readFile(PROGRESS_PATH, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (error) {
    if (error.code === "ENOENT" || error instanceof SyntaxError) return {};
    throw error;
  }
}

export async function getProgress() {
  const progress = await readProgressFile();
  return {
    solved: progress.solved && typeof progress.solved === "object" ? progress.solved : {},
    attempts: progress.attempts && typeof progress.attempts === "object" ? progress.attempts : {},
  };
}

export async function attachProgress(questions) {
  const progress = await getProgress();
  return questions.map((question) => ({
    ...question,
    solved: Boolean(progress.solved[question.slug]),
    attempts: progress.attempts[question.slug] ?? 0,
  }));
}

export async function recordAttempt(slug, passed) {
  const progress = await readProgressFile();
  progress.attempts = progress.attempts ?? {};
  progress.solved = progress.solved ?? {};
  progress.attempts[slug] = (progress.attempts[slug] ?? 0) + 1;

  if (passed) {
    progress.solved[slug] = progress.solved[slug] ?? {
      solvedAt: new Date().toISOString(),
    };
  }

  const tempPath = `${PROGRESS_PATH}.${process.pid}.tmp`;
  await writeFile(tempPath, `${JSON.stringify(progress, null, 2)}\n`);
  await rename(tempPath, PROGRESS_PATH);
}

export async function clearProgress() {
  const { rm } = await import("node:fs/promises");
  await rm(PROGRESS_PATH, { force: true });
}

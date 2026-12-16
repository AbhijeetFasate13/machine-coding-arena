import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const QUESTIONS_DIR = path.join(ROOT, "questions");
const EXPECTED_MINIMUM_QUESTIONS = 31;
const DIFFICULTIES = new Set(["Easy", "Medium", "Hard"]);
const TYPES = new Set(["build", "debug"]);

interface Manifest {
  slug: string;
  title: string;
  description: string;
  difficulty: string;
  minutes: number;
  tags: string[];
  type: string;
  order: number;
}

interface Question extends Manifest {
  directory: string;
}

async function loadQuestions(): Promise<Question[]> {
  const entries = await readdir(QUESTIONS_DIR, { withFileTypes: true });
  const questions: Question[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const directory = path.join(QUESTIONS_DIR, entry.name);
    const manifest = JSON.parse(
      await readFile(path.join(directory, "question.json"), "utf8"),
    ) as Manifest;
    questions.push({ ...manifest, directory });
  }

  return questions.sort((a, b) => a.order - b.order);
}

async function listFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { recursive: true });
  return entries
    .map((entry) => String(entry))
    .filter((entry) => !entry.startsWith("."));
}

async function readQuestionFile(question: Question, file: string): Promise<string> {
  return readFile(path.join(question.directory, file), "utf8");
}

const questions = await loadQuestions();

describe("question catalog", () => {
  it("contains the advertised catalogue", () => {
    expect(questions.length).toBeGreaterThanOrEqual(EXPECTED_MINIMUM_QUESTIONS);
  });

  it("has unique slugs, titles, and order values", () => {
    expect(new Set(questions.map((question) => question.slug)).size).toBe(questions.length);
    expect(new Set(questions.map((question) => question.title)).size).toBe(questions.length);
    expect(new Set(questions.map((question) => question.order)).size).toBe(questions.length);
  });

  it("has valid manifest fields", () => {
    for (const question of questions) {
      expect(question.slug, `${question.directory}: slug`).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(question.title.length, `${question.slug}: title`).toBeGreaterThan(0);
      expect(question.description.length, `${question.slug}: description`).toBeGreaterThan(20);
      expect(DIFFICULTIES.has(question.difficulty), `${question.slug}: difficulty`).toBe(true);
      expect(TYPES.has(question.type), `${question.slug}: type`).toBe(true);
      expect(question.minutes, `${question.slug}: minutes`).toBeGreaterThan(0);
      expect(question.tags.length, `${question.slug}: tags`).toBeGreaterThanOrEqual(2);
      expect(question.order, `${question.slug}: order`).toBeGreaterThan(0);
    }
  });

  it("keeps the manifest slug in sync with the directory name", () => {
    for (const question of questions) {
      expect(path.basename(question.directory)).toBe(question.slug);
    }
  });
});

describe("question files", () => {
  it("has a README with the required sections", async () => {
    for (const question of questions) {
      const readme = await readQuestionFile(question, "README.md");
      expect(readme, `${question.slug}: title heading`).toMatch(
        new RegExp(`^# ${question.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, "m"),
      );
      expect(readme, `${question.slug}: requirements`).toContain("## Requirements");
      expect(readme, `${question.slug}: running tests`).toContain("## Running the tests");
      expect(readme, `${question.slug}: difficulty`).toContain(question.difficulty);
      expect(readme, `${question.slug}: time`).toContain(`${question.minutes} minutes`);
    }
  });

  it("has a starter, tests, and a reference solution", async () => {
    for (const question of questions) {
      const sourceFiles = await listFiles(path.join(question.directory, "src"));
      const testFiles = await listFiles(path.join(question.directory, "tests"));
      const solutionFiles = await listFiles(path.join(question.directory, "solution"));

      expect(sourceFiles, `${question.slug}: src`).toContain("index.ts");
      expect(testFiles, `${question.slug}: tests`).toContain("index.test.ts");
      expect(solutionFiles, `${question.slug}: solution`).toContain("index.ts");
    }
  });

  it("imports the subject from ../src in every test file", async () => {
    for (const question of questions) {
      const testFiles = (await listFiles(path.join(question.directory, "tests"))).filter((file) =>
        file.endsWith(".test.ts"),
      );
      expect(testFiles.length, `${question.slug}: test file count`).toBeGreaterThan(0);
      for (const file of testFiles) {
        const content = await readQuestionFile(question, path.join("tests", file));
        expect(content, `${question.slug}/${file}: imports ../src`).toMatch(
          /from\s+["']\.\.\/src(?:\/[^"']*)?["']/,
        );
      }
    }
  });

  it("does not contain focused tests or machine-specific paths", async () => {
    for (const question of questions) {
      const files = [
        ...(await listFiles(path.join(question.directory, "src"))).map((file) => path.join("src", file)),
        ...(await listFiles(path.join(question.directory, "tests"))).map((file) => path.join("tests", file)),
        ...(await listFiles(path.join(question.directory, "solution"))).map((file) =>
          path.join("solution", file),
        ),
      ];

      for (const file of files) {
        if (!/\.(ts|tsx|js|mjs)$/.test(file)) continue;
        const content = await readQuestionFile(question, file);
        expect(content, `${question.slug}/${file}: focused test`).not.toMatch(
          /\b(?:it|test|describe)\.only\s*\(/,
        );
        expect(content, `${question.slug}/${file}: absolute path`).not.toMatch(
          /\/Users\/[^/\s]+/,
        );
      }
    }
  });

  it("does not leave placeholder markers in reference solutions", async () => {
    for (const question of questions) {
      const files = await listFiles(path.join(question.directory, "solution"));
      for (const file of files) {
        if (!/\.(ts|tsx|js|mjs)$/.test(file)) continue;
        const content = await readQuestionFile(question, path.join("solution", file));
        expect(content, `${question.slug}/solution/${file}: TODO`).not.toMatch(
          /\b(?:TODO|FIXME|Not implemented)\b/,
        );
      }
    }
  });
});

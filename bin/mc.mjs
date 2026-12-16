#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { accessSync } from "node:fs";
import { access, cp, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import {
  ROOT,
  filterQuestions,
  findQuestion,
  loadQuestions,
} from "../lib/catalog.mjs";
import {
  attachProgress,
  clearProgress,
  getProgress,
  recordAttempt,
} from "../lib/progress.mjs";

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, text) => (useColor ? `\x1b[${code}m${text}\x1b[0m` : text);
const bold = (text) => paint("1", text);
const dim = (text) => paint("2", text);
const cyan = (text) => paint("36", text);
const green = (text) => paint("32", text);
const yellow = (text) => paint("33", text);
const red = (text) => paint("31", text);

const HELP = `${bold("Machine Coding Arena")}

${bold("USAGE")}
  mc <command> [options]

${bold("COMMANDS")}
  list                    List every challenge
  start <slug>            Show a challenge brief and how to begin
  test <slug>             Run the tests for one challenge
  test <slug> --solution  Run the tests against the reference solution
  test <slug> --watch     Re-run tests on file changes
  solution <slug>         Copy the reference solution into src/ (backs up src/)
  reset <slug>            Restore src/ from git
  random                  Pick an unsolved challenge
  progress                Show your local progress
  verify                  Validate the catalog and every reference solution
  doctor                  Check the local toolchain
  help                    Show this help

${bold("LIST OPTIONS")}
  --difficulty <easy|medium|hard>
  --type <build|debug>
  --tag <text>
  --solved | --unsolved
  --json

${bold("EXAMPLES")}
  mc list --difficulty easy
  mc start rate-limiter
  mc test rate-limiter
  mc test rate-limiter --solution
  mc random
`;

function fail(message) {
  console.error(`${red("error")} ${message}`);
  process.exitCode = 1;
}

function parseFlags(args) {
  const flags = {};
  const positional = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const [rawName, inlineValue] = arg.slice(2).split("=", 2);
    const name = rawName.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
    if (inlineValue !== undefined) {
      flags[name] = inlineValue;
      continue;
    }
    const next = args[index + 1];
    if (next !== undefined && !next.startsWith("--")) {
      flags[name] = next;
      index += 1;
    } else {
      flags[name] = true;
    }
  }
  return { flags, positional };
}

async function loadWithProgress() {
  return attachProgress(await loadQuestions());
}

function requireSlug(positional) {
  const slug = positional[0];
  if (!slug) {
    fail("missing <slug>. Run `mc list` to see the available challenges.");
    return null;
  }
  return slug;
}

async function resolveQuestion(slug) {
  const questions = await loadWithProgress();
  const question = findQuestion(questions, slug);
  if (!question) {
    const suggestions = questions
      .filter(
        (candidate) =>
          candidate.slug.includes(slug) || candidate.title.toLowerCase().includes(slug.toLowerCase()),
      )
      .slice(0, 5);
    fail(`unknown challenge "${slug}".`);
    if (suggestions.length > 0) {
      console.error(`Did you mean: ${suggestions.map((q) => q.slug).join(", ")}?`);
    } else {
      console.error("Run `mc list` to see every challenge.");
    }
    return null;
  }
  return question;
}

async function commandList(args) {
  const { flags } = parseFlags(args);
  let questions = await loadWithProgress();
  questions = filterQuestions(questions, {
    difficulty: flags.difficulty,
    type: flags.type,
    tag: flags.tag,
    solved: flags.solved === true ? true : flags.unsolved === true ? false : undefined,
  });

  if (flags.json) {
    console.log(
      JSON.stringify(
        questions.map(({ directory, readmePath, srcPath, testsPath, solutionPath, ...question }) => question),
        null,
        2,
      ),
    );
    return;
  }

  if (questions.length === 0) {
    console.log("No challenges match those filters.");
    return;
  }

  console.log("");
  console.log(
    dim("  #  stat  level   time  challenge                                      tags"),
  );
  console.log(dim("  " + "─".repeat(110)));
  for (const question of questions) {
    const status = question.solved ? green("done") : dim("    ");
    const line = [
      String(question.order).padStart(2, "0"),
      status,
      question.difficulty.padEnd(6),
      `${String(question.minutes).padStart(2)}m`,
      question.title.slice(0, 44).padEnd(44),
      dim(`[${question.tags.join(", ")}]`),
    ].join("  ");
    console.log(line);
  }
  console.log("");
  const solved = questions.filter((question) => question.solved).length;
  console.log(
    dim(
      `${questions.length} challenge${questions.length === 1 ? "" : "s"} shown · ${solved} solved locally · run \`mc start <slug>\``,
    ),
  );
  console.log("");
}

async function commandStart(args) {
  const { flags, positional } = parseFlags(args);
  const slug = requireSlug(positional);
  if (!slug) return;
  const question = await resolveQuestion(slug);
  if (!question) return;

  if (flags.readme) {
    console.log(await readFile(question.readmePath, "utf8"));
    return;
  }

  console.log("");
  console.log(`${bold(question.title)}  ${dim(`#${question.order}`)}`);
  console.log(dim("─".repeat(72)));
  console.log(question.description);
  console.log("");
  console.log(
    `${yellow(question.difficulty)} · ${question.minutes} minutes · ${question.type === "debug" ? "debugging" : "build"} · ${question.tags.join(", ")}`,
  );
  console.log("");
  console.log(`${bold("Brief")}      ${path.relative(ROOT, question.readmePath)}`);
  console.log(`${bold("Edit")}       ${path.relative(ROOT, question.srcPath)}/`);
  console.log(`${bold("Tests")}      ${path.relative(ROOT, question.testsPath)}/`);
  if (await pathExists(question.solutionPath)) {
    console.log(`${bold("Solution")}   ${path.relative(ROOT, question.solutionPath)}/`);
  }
  console.log("");
  console.log(`${bold("Run the tests")}  ${cyan(`mc test ${question.slug}`)}`);
  console.log(`${bold("Read the brief")} ${dim(`cat ${path.relative(ROOT, question.readmePath)}`)}`);
  console.log("");
}

function vitestBinary() {
  const binary = path.join(ROOT, "node_modules", ".bin", "vitest");
  try {
    accessSync(binary);
    return binary;
  } catch {
    return null;
  }
}

async function commandTest(args) {
  const { flags, positional } = parseFlags(args);
  const slug = requireSlug(positional);
  if (!slug) return;
  const question = await resolveQuestion(slug);
  if (!question) return;

  if (flags.solution) {
    const result = spawnSync(
      process.execPath,
      [
        path.join(ROOT, "scripts", "verify-solutions.mjs"),
        question.slug,
        ...(flags.keep ? ["--keep"] : []),
      ],
      { cwd: ROOT, stdio: "inherit", env: { ...process.env, FORCE_COLOR: useColor ? "1" : "0" } },
    );
    if (result.status !== 0) process.exitCode = result.status ?? 1;
    return;
  }

  const binary = vitestBinary();
  if (!binary) {
    fail("dependencies are not installed. Run `npm install` (or rebuild the Docker image).");
    return;
  }

  const testPath = path.relative(ROOT, path.join(question.testsPath));
  const vitestArgs = flags.watch
    ? [testPath]
    : ["run", testPath, "--reporter=default"];
  const result = spawnSync(binary, vitestArgs, {
    cwd: ROOT,
    stdio: "inherit",
    env: { ...process.env, FORCE_COLOR: useColor ? "1" : "0" },
  });

  const passed = result.status === 0;
  if (!flags.watch) {
    await recordAttempt(question.slug, passed);
  }

  if (passed) {
    console.log("");
    console.log(green(`✓ ${question.title} — all tests passed.`));
    console.log("");
  } else if (result.status !== null) {
    console.log("");
    console.log(red(`✗ ${question.title} — tests failed.`));
    console.log(dim("  Re-read the brief, then run the command again."));
    console.log("");
  }
  process.exitCode = result.status ?? 1;
}

async function commandSolution(args) {
  const { positional } = parseFlags(args);
  const slug = requireSlug(positional);
  if (!slug) return;
  const question = await resolveQuestion(slug);
  if (!question) return;

  const hasSolution = await pathExists(question.solutionPath);
  if (!hasSolution) {
    fail(`${slug} does not have a reference solution yet.`);
    return;
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backup = path.join(question.directory, `.src-backup-${stamp}`);
  await rename(question.srcPath, backup);
  try {
    await cp(question.solutionPath, question.srcPath, { recursive: true });
  } catch (error) {
    await rm(question.srcPath, { recursive: true, force: true });
    await rename(backup, question.srcPath);
    fail(`could not apply the solution: ${error.message}`);
    return;
  }

  console.log(green(`✓ Reference solution copied into ${path.relative(ROOT, question.srcPath)}/`));
  console.log(dim(`  Your previous src/ was backed up to ${path.relative(ROOT, backup)}/`));
  console.log(dim(`  Restore it with: mc reset ${slug}`));
}

async function commandReset(args) {
  const { positional } = parseFlags(args);
  const slug = requireSlug(positional);
  if (!slug) return;
  const question = await resolveQuestion(slug);
  if (!question) return;

  const result = spawnSync("git", ["checkout", "--", path.relative(ROOT, question.srcPath)], {
    cwd: ROOT,
    stdio: "inherit",
  });
  if (result.status !== 0) {
    fail("could not restore src/ from git. Is this a git checkout?");
    return;
  }
  console.log(green(`✓ Restored ${path.relative(ROOT, question.srcPath)}/ from git.`));
}

async function commandRandom(args) {
  const { flags } = parseFlags(args);
  let questions = await loadWithProgress();
  questions = filterQuestions(questions, {
    difficulty: flags.difficulty,
    type: flags.type,
    tag: flags.tag,
  });
  const unsolved = questions.filter((question) => !question.solved);
  const pool = unsolved.length > 0 ? unsolved : questions;
  if (pool.length === 0) {
    console.log("No challenges match those filters.");
    return;
  }
  const question = pool[Math.floor(Math.random() * pool.length)];
  console.log("");
  console.log(`Your challenge: ${bold(question.title)} ${dim(`(${question.difficulty}, ${question.minutes}m)`)}`);
  console.log(`${question.description}`);
  console.log("");
  console.log(`Start with: ${cyan(`mc start ${question.slug}`)}`);
  console.log("");
}

async function commandProgress() {
  const questions = await loadWithProgress();
  const solved = questions.filter((question) => question.solved);
  const totalMinutes = solved.reduce((sum, question) => sum + question.minutes, 0);

  console.log("");
  console.log(bold("Local progress"));
  console.log(dim("─".repeat(40)));
  console.log(`Solved: ${green(String(solved.length))} / ${questions.length}`);
  console.log(`Practice time: ${totalMinutes} minutes`);
  for (const difficulty of ["Easy", "Medium", "Hard"]) {
    const group = questions.filter((question) => question.difficulty === difficulty);
    const done = group.filter((question) => question.solved).length;
    console.log(`  ${difficulty.padEnd(7)} ${done}/${group.length}`);
  }
  if (solved.length > 0) {
    console.log("");
    console.log(dim("Recently solved:"));
    for (const question of solved.slice(-5).reverse()) {
      console.log(`  ✓ ${question.title}`);
    }
  }
  console.log("");
}

async function commandVerify() {
  const result = spawnSync(process.execPath, [path.join(ROOT, "scripts", "verify-all.mjs")], {
    cwd: ROOT,
    stdio: "inherit",
  });
  process.exitCode = result.status ?? 1;
}

async function commandDoctor() {
  const questions = await loadQuestions();
  const solved = await getProgress();
  const checks = [];
  const major = Number(process.versions.node.split(".")[0]);
  const minor = Number(process.versions.node.split(".")[1]);
  checks.push([
    "Node.js >= 22.12",
    major > 22 || (major === 22 && minor >= 12),
    process.version,
  ]);
  checks.push(["Dependencies installed", Boolean(vitestBinary()), vitestBinary() ? "vitest found" : "run npm install"]);
  const git = spawnSync("git", ["rev-parse", "--is-inside-work-tree"], { cwd: ROOT, encoding: "utf8" });
  checks.push(["Git checkout", git.status === 0, git.stdout.trim() || "not a git repository"]);
  const docker = spawnSync("docker", ["--version"], { encoding: "utf8" });
  checks.push(["Docker", docker.status === 0, docker.stdout.trim() || "not installed"]);
  checks.push(["Challenges", questions.length > 0, `${questions.length} found`]);
  const solutionChecks = await Promise.all(
    questions.map(async (question) => (await pathExists(question.solutionPath)) === true),
  );
  checks.push([
    "Reference solutions",
    solutionChecks.every(Boolean),
    `${solutionChecks.filter(Boolean).length}/${questions.length} present`,
  ]);

  console.log("");
  console.log(bold("Toolchain"));
  console.log(dim("─".repeat(50)));
  for (const [label, ok, detail] of checks) {
    console.log(`${ok ? green("✓") : red("✗")} ${label.padEnd(24)} ${dim(detail)}`);
  }
  console.log("");
  console.log(dim(`Progress file: ${Object.keys(solved.solved).length} solved`));
  console.log("");
}

async function pathExists(target) {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  switch (command) {
    case undefined:
    case "help":
    case "--help":
    case "-h":
      console.log(HELP);
      return;
    case "list":
    case "ls":
      await commandList(args);
      return;
    case "start":
      await commandStart(args);
      return;
    case "test":
      await commandTest(args);
      return;
    case "solution":
      await commandSolution(args);
      return;
    case "reset":
      await commandReset(args);
      return;
    case "random":
      await commandRandom(args);
      return;
    case "progress":
      await commandProgress();
      return;
    case "verify":
      await commandVerify();
      return;
    case "doctor":
      await commandDoctor();
      return;
    case "clear-progress":
      await clearProgress();
      console.log(green("✓ Local progress cleared."));
      return;
    default:
      fail(`unknown command "${command}".`);
      console.log(HELP);
      process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(red("error"), error);
  process.exitCode = 1;
});

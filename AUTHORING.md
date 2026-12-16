# Authoring a challenge

This document is the contract for every question in the repository. It is written
for contributors and for AI agents generating new challenges. Read the reference
question at `questions/rate-limiter/` before you start.

## The shape of a question

```
questions/<slug>/
├── question.json       # catalog metadata (already created for new questions)
├── README.md           # the brief the candidate reads
├── src/
│   └── index.ts        # starter code the candidate edits
├── tests/
│   └── index.test.ts   # hidden-in-plain-sight tests; imports ../src/index.js
└── solution/
    └── index.ts        # reference implementation; tests must pass against it
```

A question may have additional files inside `src/`, `tests/`, and `solution/` when
the problem genuinely needs them (for example a small parser module). Tests must
still import the public subject from `../src/index.js`.

## Non-negotiable rules

1. **Never edit shared files while authoring a question.** Only touch
   `questions/<your-slug>/`. Do not edit `package.json`, `package-lock.json`,
   `vitest.config.ts`, `tests/meta.test.ts`, `bin/`, `lib/`, `scripts/`, or the
   root README.
2. **No new dependencies.** The repository already includes `express`,
   `supertest`, `better-sqlite3`, and `zod`. Use the standard library for
   everything else.
3. **The reference solution must pass every test.** Verify it with
   `node scripts/verify-solutions.mjs <slug>`.
4. **The starter must fail.** A build starter throws from the unimplemented
   methods; a debugging starter contains bugs that the tests expose. Never ship a
   starter that already passes.
5. **Tests are deterministic.** Inject clocks, ID generators, and randomness.
   Never sleep, use real timers, hit the network, or depend on the machine's
   timezone. Tests must pass in parallel with every other question.
6. **The README is the specification.** If a behavior is tested, it must be
   stated in the README. If it is not stated, do not test it.
7. **Keep the public API in `src/index.ts`.** Export every type and function the
   candidate is expected to use. The solution must expose the same API.

## question.json

The manifest is seeded before authoring. Do not change it unless the title or
description is factually wrong. Keep the slug aligned with the directory name and
keep the `order` unique.

```json
{
  "slug": "rate-limiter",
  "title": "Rate Limiter",
  "description": "Build a rate limiter that guards an LLM API gateway. ...",
  "difficulty": "Easy",
  "minutes": 45,
  "tags": ["API Design", "Backend", "Concurrency", "In-Memory"],
  "type": "build",
  "order": 1
}
```

- `type: "build"` — the candidate implements a mostly empty starter.
- `type: "debug"` — the candidate repairs a plausible but buggy implementation.
- Difficulty and minutes are part of the promise. A 45-minute question should be
  solvable by one experienced engineer in 45 minutes.

## README template

Use this structure. The first line must be exactly `# <title>` and the metadata
line must contain the difficulty and the number of minutes.

```markdown
# <Title>

**<Difficulty> · <N> minutes · <Build|Debug> · <tag>, <tag>, <tag>**

A short story that explains why this service exists and what is at stake.

## What you are building

A precise description of the system, the data model, and the two or three
interesting constraints. For a debugging question, add a `### Symptoms` section
that describes the observed failures without giving away the fix.

## Public API

```ts
// The exact exported types, classes, and functions, with comments.
```

## Requirements

### <Area>

- Testable bullet points. Be explicit about validation, ordering, rounding,
  expiry, status codes, error shapes, and concurrency semantics.
- State the boundary behavior. For example: "an entry expires at exactly
  `now - windowMs` and is removed before the decision".

## Examples

A few short examples showing inputs and expected outputs. Examples are part of
the contract.

## Constraints

- Pure in-memory / SQLite / HTTP / no external services.
- No new dependencies.
- Time and ID sources are injected.

## Running the tests

```bash
mc test <slug>
```

Reference solution: `mc test <slug> --solution`.
```

Aim for 80–170 lines. Detailed enough that a candidate never has to guess, short
enough to read in a few minutes.

## Starter vs solution

### Build questions

The starter should:

- Export the complete public API and types.
- Set up dependency injection in the constructor or factory.
- Throw `new Error("Not implemented: <Method>")` from the core behavior.
- Keep trivial validation/setup where it helps the shape of the solution, but do
  not give away the algorithm.
- Compile under `tsc --noEmit`.

The solution should be a complete, idiomatic implementation with no TODOs or
`Not implemented` markers.

### Debug questions

The starter is a realistic implementation with **3–6 deliberate bugs**. Good bug
families:

- Off-by-one boundaries, wrong comparison operators, inclusive vs exclusive
  expiry.
- Double-spending or lost updates under concurrent `Promise.all` calls.
- Ownership checks applied after a mutation instead of before.
- Missing validation that lets `NaN`, empty strings, or negative numbers through.
- Transactions that are not atomic, or a rollback that only covers half the
  mutation.
- Sorting with an unstable comparator or a missing tie-breaker.
- A cache/idempotency key that is written after the side effect instead of before.
- Timezone-dependent date arithmetic.
- A SQL query that interpolates user input or omits a `WHERE owner_id = ?`.
- A parser that accepts trailing garbage or silently coerces invalid input.

The starter must compile and look plausible. Do not leave comments that point at
the bugs. The README describes symptoms and expected behavior; the tests encode
the expected behavior.

## Tests

Use Vitest. Import the subject explicitly:

```ts
import { describe, expect, it } from "vitest";
import { Thing, type ThingOptions } from "../src/index.js";
```

### Coverage requirements

At least **10 `it` blocks**, and at least one test for each of:

- The happy path and the main return shape.
- Boundaries (zero, exactly at a limit, just past a limit, empty input).
- Invalid input and the documented error type/message.
- Isolation between users/accounts/keys/requests.
- Idempotency or retry behavior when the problem has it.
- Concurrency when the README promises it.
- Persistence/restart when the problem has it.
- Cleanup/close behavior when the problem owns resources.

60-minute questions usually land at 12–18 tests. 75-minute questions at 15–22.

### Determinism checklist

- Inject `now: () => number`; advance a local variable, not the system clock.
- Inject ID generators (`() => "id-1"`) instead of `crypto.randomUUID()`.
- Use `vi.useFakeTimers()` only when the public API inherently uses timers, and
  always restore them in `afterEach`.
- For async race tests, use controlled promises or barriers:
  ```ts
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const first = service.operation();
  await Promise.resolve();
  release();
  await first;
  ```
- Do not assert on elapsed real time.
- Sort or key results explicitly before asserting.
- Avoid whole-object snapshots; assert the fields the README specifies.

### Test hygiene

- No `it.only`, `describe.only`, or `test.only`.
- No `console.log`.
- No absolute paths such as `/Users/...`.
- Use `mkdtemp(path.join(os.tmpdir(), "mc-<slug>-"))` for file tests and remove
  the directory in `afterEach`.
- Use `:memory:` SQLite for most tests. Use a temp file only when the test is
  specifically about restart persistence, and close the database before reopening.
- Close Express apps? Supertest does not require a listening server. Do not call
  `app.listen`.
- Restore mocks and fake timers.

## TypeScript conventions

- The repository uses `"type": "module"` and NodeNext resolution. Relative
  imports need a `.js` extension:
  ```ts
  import { helper } from "./helper.js";
  ```
- Use `node:` prefixed imports (`node:crypto`, `node:fs/promises`, `node:path`).
- Prefer `interface`/`type` for public shapes. Avoid `any`; use `unknown` plus
  narrowing at boundaries.
- Export the public API from `src/index.ts`, even when the implementation lives in
  another file.
- `better-sqlite3`:
  ```ts
  import Database from "better-sqlite3";
  const db = new Database(":memory:");
  ```
- Express:
  ```ts
  import express from "express";
  import request from "supertest";
  ```
- Do not add `express.json()` inside route handlers; add it once in `createApp`.

## Domain recipes

### HTTP APIs

- Export `createApp(deps?)` returning an Express app. Never call `listen`.
- Use JSON request/response bodies and meaningful status codes:
  `200`, `201`, `204`, `400`, `401`, `403`, `404`, `409`, `422`, `428`, `500`.
- Define the error shape in the README, for example `{ error: "message" }`.
- For idempotency, specify the header name, the replay behavior, and what happens
  when the same key is reused with a different body (`409`).
- For optimistic concurrency, specify the version field and the `If-Match` or
  request-body version semantics.
- Test with `supertest(app)`; do not start a server.

### SQLite

- Open `:memory:` in tests unless restart persistence is the point.
- Create the schema in the constructor or factory; make it idempotent.
- Use prepared statements and bound parameters. Never interpolate user input.
- Wrap multi-row changes in `db.transaction(...)`.
- Enable `db.pragma("foreign_keys = ON")` when using foreign keys.
- Expose `close()` and call it in `afterEach`.
- For restart tests, close the first instance before opening the second.

### Document-store / MongoDB-style questions

External MongoDB is not available in the container. Use the provided repository
interface and an in-memory adapter, and document that clearly. Model the parts
that matter: async reads/writes, unique-key conflicts, and version checks. The
candidate repairs the service layer, not the adapter.

### File I/O and hashing

- Accept a root directory; never use a hard-coded path.
- Hash with `createHash("sha256")` over a stream or buffer.
- On a hash match, compare exact bytes before declaring duplicates. A hash
  collision must not cause data loss.
- Isolate per-file failures: one unreadable file must not abort the batch.
- Handle symlinks explicitly (skip or resolve) and state the choice.
- Never delete a file unless the README says deduplication is destructive; prefer
  reporting groups.

### Money and arithmetic

- Use integer minor units (cents) for money. Document any rounding rule.
- Avoid `0.1 + 0.2` in assertions; compare integers.
- For percentage splits, specify the rounding direction and where the remainder
  goes.
- For large quantities, consider `Number.MAX_SAFE_INTEGER` and test overflow.

### Time

- All durations are milliseconds unless stated otherwise.
- Inject `now`. Use UTC for calendar arithmetic.
- Define expiry boundaries explicitly: "expires when `now >= expiresAt`".
- Test exactly at the boundary, one millisecond before, and one after.

### Concurrency

JavaScript is single-threaded, so "thread-safe" means the read-modify-write path
must be synchronous or protected by an async mutex. Tests should demonstrate
interleaving with `Promise.all` and controlled gates, not with `setTimeout`.
When a service exposes async methods, do not `await` in the middle of a critical
section unless the design uses a per-key queue and the README explains it.

### Graph and routing questions

- Validate rates (`> 0`, finite) and currency codes.
- Define tie-breaking for equal-cost routes (for example, lexicographically
  smallest path).
- For "single-hop" APIs, do not silently fall back to multi-hop.
- Guard against cycles in multi-hop search.
- State precision expectations; compare with a tolerance only when necessary.

### Frontend-shaped state questions

These are pure TypeScript state models, not React components. Do not add a UI
framework. Export a class or factory with:

- `getState()` returning a deep-enough copy that callers cannot mutate internals.
- Mutating methods with documented validation and return values.
- Selectors/filters that preserve the documented state.
- Tests that mutate a returned snapshot and prove the store is unaffected.

## Calibration

| Difficulty | Time | Scope | Tests |
| --- | --- | --- | --- |
| Easy | 45 min | One class or two functions, one or two tricky edges | 10–14 |
| Medium | 60 min | 2–4 behaviors, concurrency/DB/persistence | 12–18 |
| Hard | 75 min | HTTP/DB/parser with several error paths | 15–22 |

If a question is taking more than the stated time to describe, cut scope instead
of adding more requirements. A tight, well-tested exercise beats a sprawling one.

## Verification

From the repository root:

```bash
# The solution must pass.
node scripts/verify-solutions.mjs <slug>

# The starter must fail (build: throws; debug: bugs exposed).
node bin/mc.mjs test <slug>

# Type-check. Ignore errors from questions you do not own while the catalogue is
# being authored; there must be no errors in your files at the end.
npx tsc --noEmit --pretty false
```

A solution verification run copies the question into
`questions/.verify/<slug>/`, swaps in the solution, and runs the tests with a
temporary Vitest config. It does not modify your files.

## Definition of done

- [ ] `question.json` is valid and matches the directory.
- [ ] README has the title, difficulty, minutes, `## Requirements`, `## Public API`,
      examples, constraints, and `## Running the tests`.
- [ ] Starter compiles and fails.
- [ ] Solution compiles and passes every test.
- [ ] At least 10 meaningful tests, deterministic and isolated.
- [ ] No new dependencies, no shared-file edits.
- [ ] `node scripts/verify-solutions.mjs <slug>` prints PASS.
- [ ] `node bin/mc.mjs test <slug>` fails as expected.
- [ ] No `TODO`, `FIXME`, or `Not implemented` in the solution.
- [ ] No absolute paths, focused tests, or console logging.

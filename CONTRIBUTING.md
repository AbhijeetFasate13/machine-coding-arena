# Contributing

Thanks for helping make Machine Coding Arena better. The goal is simple: every
challenge should be realistic, self-contained, deterministic, and solvable in the
time advertised on its card.

## Ways to contribute

- **Add a question.** Follow `AUTHORING.md` and open a pull request.
- **Improve a brief.** If a requirement is ambiguous or a test asserts something
  the README does not promise, fix the brief or the test.
- **Add a reference solution** to a question that does not have one.
- **Report a flaky test.** Include the question slug, the command you ran, and the
  full failure output.
- **Improve the runner or Docker setup.** Keep it dependency-light and boring.

## Development setup

```bash
git clone <your-fork>
cd machine-coding-arena
npm install
npm run verify
```

Docker is the primary supported workflow:

```bash
docker compose run --rm dev
```

Inside the container, `mc` is on your `PATH`.

## Adding a question

1. Scaffold `questions/<slug>/` with the template:
   ```bash
   npm run new -- my-question "My Question" Medium 60 build "Backend,Concurrency"
   ```
   Then follow the layout described in `AUTHORING.md`.
2. Write the README first. It is the contract.
3. Build a starter that fails, a test suite that is deterministic, and a
   reference solution that passes.
4. Run:
   ```bash
   node scripts/verify-solutions.mjs <slug>
   node bin/mc.mjs test <slug>        # expected to fail
   npm run verify                     # full repository check
   ```
5. Add the question to the catalog table in the root README. Keep the table
   sorted by `order`.
6. Open a PR using the template. Describe the intended solution shape and any
   deliberate simplifications (for example, an in-memory adapter instead of a real
   MongoDB instance).

## Quality bar

A question is ready when:

- The README states every behavior the tests assert.
- The starter fails and the solution passes.
- Tests do not depend on wall-clock time, random IDs, the host timezone, network
  access, or leftover files.
- The test suite has at least 10 meaningful tests and runs in under 5 seconds.
- The question fits the advertised difficulty and time.
- `npm run verify` passes on a clean checkout.
- No new runtime dependencies unless the maintainers agree first.

## Style

- TypeScript, strict mode, ESM, NodeNext resolution.
- Use `node:` imports.
- Prefer small, focused modules; export the public API from `src/index.ts`.
- Comments explain *why*, not *what*. Do not narrate obvious code.
- Tests describe behavior in plain language.
- No emoji in code or filenames. Emoji in the CLI output is fine.

## Commit messages

Use a short imperative subject:

```
add currency conversion challenge
fix flaky sliding-window expiry test
docs: clarify idempotency replay semantics
```

## Code of conduct

Be kind, assume good intent, and critique the work rather than the person. See
`CODE_OF_CONDUCT.md`.

## License

By contributing, you agree that your contribution is licensed under the MIT
License in `LICENSE`.

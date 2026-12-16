# Machine Coding Arena

[![CI](https://github.com/AbhijeetFasate13/machine-coding-arena/actions/workflows/ci.yml/badge.svg)](https://github.com/AbhijeetFasate13/machine-coding-arena/actions/workflows/ci.yml)
[![CodeQL](https://github.com/AbhijeetFasate13/machine-coding-arena/actions/workflows/codeql.yml/badge.svg)](https://github.com/AbhijeetFasate13/machine-coding-arena/actions/workflows/codeql.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/node-%3E%3D22.12-brightgreen.svg)](package.json)
[![Docker](https://img.shields.io/badge/docker-compose-2496ED.svg)](docker-compose.yml)

A curated, Docker-first collection of machine coding interview challenges. Spin
up one container, pick a question, edit real TypeScript, and run a deterministic
test suite. No accounts, no cloud services, no setup archaeology.

```bash
git clone <your-fork-url> machine-coding-arena
cd machine-coding-arena
docker compose run --rm dev
```

Inside the container:

```bash
mc list
mc start rate-limiter
mc test rate-limiter
```

## Why this exists

Most "practice projects" are either toy algorithms or half-finished clones. This
repository focuses on the kind of work you actually do in a machine coding round:

- **Realistic services** — rate limiters, ledgers, reservations, reconciliation,
  feature flags, recommendation rules, streaming processors, HTTP APIs.
- **Real constraints** — idempotency, optimistic concurrency, atomic
  transactions, bounded memory, failure isolation, timezone-aware expiry.
- **Deterministic tests** — injected clocks and IDs, no sleeps, no network, no
  flaky CI.
- **A reference solution for every question** — compare your design after you
  finish, not before.

The catalogue has **31 challenges**: 4 easy, 24 medium, and 3 hard, spanning
45–75 minutes. Questions are marked as either **build** (implement from a
skeleton) or **debug** (repair a plausible implementation with hidden defects).

## Quick start

### Docker (recommended)

Requirements: Docker with Compose v2.

```bash
docker compose run --rm dev
```

The image installs Node.js 24 and the repository dependencies. Your working tree
is bind-mounted, so edits persist on the host. The first run may take a minute
while the image builds.

### Local

Requirements: Node.js 22.12 or newer.

```bash
npm install
npm run mc -- list
npm run mc -- test rate-limiter
```

Or put the CLI on your `PATH`:

```bash
npm link
mc list
```

## The workflow

1. **Browse** the catalogue with `mc list`. Filter by difficulty, type, or tag:

   ```bash
   mc list --difficulty easy
   mc list --type debug --tag concurrency
   ```

2. **Read the brief** with `mc start <slug>`. Every question has an exact API,
   behavioral requirements, examples, and constraints.

3. **Implement** in `questions/<slug>/src/`. The tests import that file directly.

4. **Run the tests**:

   ```bash
   mc test <slug>
   mc test <slug> --watch
   ```

5. **Stuck or finished?** Run the reference solution:

   ```bash
   mc test <slug> --solution
   mc solution <slug>   # copies it into src/, backing up your work
   mc reset <slug>      # restores src/ from git
   ```

6. **Track progress** locally. `mc test` records successful runs in
   `.mc-progress.json` (gitignored). `mc progress` shows the summary.

## CLI reference

| Command | What it does |
| --- | --- |
| `mc list` | List every challenge, with optional filters |
| `mc start <slug>` | Show the brief, files, and test command |
| `mc test <slug>` | Run one challenge's tests |
| `mc test <slug> --solution` | Run the tests against the reference solution |
| `mc test <slug> --watch` | Re-run on file changes |
| `mc solution <slug>` | Copy the reference solution into `src/` (backs up your work) |
| `mc reset <slug>` | Restore `src/` from git |
| `mc random` | Pick an unsolved challenge |
| `mc progress` | Show local progress by difficulty |
| `mc verify` | Validate the catalog, types, and every reference solution |
| `mc doctor` | Check Node, dependencies, git, and Docker |

`mc list --json` is available for tooling.

## Catalogue

<!-- CATALOG:START -->
| # | Challenge | Level | Time | Mode | Tags |
| ---: | --- | --- | ---: | --- | --- |
| 1 | [Rate Limiter](questions/rate-limiter/README.md) | Easy | 45 min | build | API Design, Backend, Concurrency, In-Memory, Rate Limiting |
| 2 | [Comments & Replies](questions/comments-and-replies/README.md) | Easy | 45 min | build | Backend, Database, System Design, Data Modeling, Concurrency |
| 3 | [URL Shortener Service](questions/url-shortener/README.md) | Medium | 60 min | build | Backend, Database, System Design, Hashing, Caching |
| 4 | [Reservation Service Incident](questions/reservation-service-incident/README.md) | Medium | 60 min | debug | AI Coding, Debugging, Concurrency, State Management |
| 5 | [File Deduplication](questions/file-deduplication/README.md) | Medium | 60 min | build | File I/O, Hashing, Memory Management, Concurrency |
| 6 | [Feature flag](questions/feature-flags/README.md) | Medium | 60 min | build | Hashing, Locking, Deterministic Assignment, Feature Flags |
| 7 | [Image Transform Pipeline](questions/image-transform-pipeline/README.md) | Medium | 45 min | build | Concurrency, Task Scheduling, Memory Management, Failure Isolation |
| 8 | [Loan Lifecycle & Balance Management](questions/loan-lifecycle/README.md) | Medium | 60 min | debug | AI Coding, Debugging, Concurrency, Transactions |
| 9 | [Return Risk Assessment](questions/return-risk-assessment/README.md) | Easy | 45 min | debug | AI Coding, Debugging, Input Validation, Scoring, Batch Processing |
| 10 | [Comment Moderation](questions/comment-moderation/README.md) | Medium | 60 min | debug | AI Coding, Debugging, Input Validation, State Management, Concurrency |
| 11 | [Retry-Safe Issue Service](questions/retry-safe-issue-service/README.md) | Hard | 75 min | build | API Design, Idempotency, Concurrency, HTTP, Pagination |
| 12 | [Personalized Movie Recommendation](questions/movie-recommendation/README.md) | Medium | 60 min | debug | AI Coding, Debugging, Recommender Systems, Ranking, Data Isolation |
| 13 | [Keyword and User Blocking](questions/keyword-user-blocking/README.md) | Medium | 60 min | build | Input Validation, State Management, Concurrency, Moderation |
| 14 | [Persistent Private Watchlists](questions/private-watchlists/README.md) | Medium | 60 min | debug | AI Coding, Debugging, Transactions, SQLite, Authorization, Data Persistence |
| 15 | [Password Reset](questions/password-reset/README.md) | Easy | 45 min | debug | AI Coding, Debugging, Configuration Management, Time Handling, Security |
| 16 | [Payment Reconciliation](questions/payment-reconciliation/README.md) | Medium | 60 min | build | Idempotency, Transactions, Concurrency, Matching, Finance |
| 17 | [Scheduled Banking Ledger](questions/scheduled-banking-ledger/README.md) | Medium | 60 min | build | State Management, Transactions, Scheduling, Ranking, History |
| 18 | [Streaming Stack Trace Processor](questions/stack-trace-processor/README.md) | Medium | 60 min | build | Stream Processing, State Management, Lazy Evaluation, Compression, Snapshots |
| 19 | [Reliable Tool-Calling Agent](questions/tool-calling-agent/README.md) | Medium | 60 min | build | LLM Agents, Tool Calling, Concurrency, Caching, Validation |
| 20 | [Actor Follows and Notifications](questions/actor-follows/README.md) | Medium | 60 min | debug | Debugging, Idempotency, Concurrency, Notifications, SQLite |
| 21 | [Inventory API](questions/inventory-api/README.md) | Hard | 75 min | debug | Debugging, Database, Authorization, Optimistic Concurrency, HTTP, MongoDB |
| 22 | [Return Approval Engine](questions/return-approval-engine/README.md) | Hard | 75 min | debug | Debugging, Parsing, Input Validation, Rule Engine, Error Isolation |
| 23 | [Event Recommendation System](questions/event-recommendation/README.md) | Medium | 60 min | debug | AI Coding, Debugging, Design Patterns, Rule Engine, Ranking |
| 24 | [Apparel Shopping Cart](questions/apparel-shopping-cart/README.md) | Medium | 60 min | build | State Management, Data Modeling, Data Isolation, Money, Cart |
| 25 | [Currency Conversion](questions/currency-conversion/README.md) | Easy | 60 min | build | Graph Algorithms, Floating-Point Arithmetic, Parsing, Currency |
| 26 | [Payment Validation](questions/payment-validation/README.md) | Medium | 60 min | build | Input Validation, State Management, Boundary Conditions, Forms |
| 27 | [Payments API](questions/payments-api/README.md) | Medium | 60 min | build | Database, REST API, Data Persistence, SQLite, Express |
| 28 | [Transactions List](questions/transactions-list/README.md) | Medium | 60 min | build | State Management, Data Isolation, Data Transformation, View Models |
| 29 | [Shipping Cost](questions/shipping-cost/README.md) | Medium | 60 min | build | Parsing, Transactions, Integer Overflow, Pricing |
| 30 | [Sales Reporting](questions/sales-reporting/README.md) | Medium | 60 min | build | Parameterized Queries, SQL, Database, Reporting |
| 31 | [Aggregate Transactions](questions/aggregate-transactions/README.md) | Medium | 60 min | build | Data Aggregation, Business Rules, Integer Arithmetic, Finance |

31 challenges. Generated from `questions/*/question.json`; run `npm run catalog` after adding or reordering a question.
<!-- CATALOG:END -->

## How the repository works

```
.
├── bin/mc.mjs                 # the CLI
├── docker/                    # container entrypoint
├── lib/                       # catalog and progress helpers
├── questions/<slug>/
│   ├── question.json          # metadata used by the CLI
│   ├── README.md              # the brief
│   ├── src/index.ts           # your working file
│   ├── tests/index.test.ts    # the test suite
│   └── solution/index.ts      # reference implementation
├── scripts/                   # verification and catalog tooling
├── tests/meta.test.ts         # repository invariants
├── AUTHORING.md               # how to add a question
└── CONTRIBUTING.md
```

Every question is self-contained. Tests import from `../src/index.js`, so you can
organize additional files inside `src/` however you like, as long as the public
API is exported from `src/index.ts`.

### Verification

```bash
npm run test:meta       # every question has the required files and metadata
npm run typecheck       # TypeScript across the repository
npm run test:solutions  # reference solutions must pass their own tests
npm run test:starters   # starters must fail (they are not supposed to be solved)
npm run verify          # all of the above, plus hygiene and catalog checks
```

CI runs the same checks on every pull request.

## Design principles

- **Deterministic by construction.** Services accept an injected clock and ID
  generator. Tests never wait for real time.
- **No hidden infrastructure.** Questions that would use Redis, MongoDB, or a
  queue use a small in-memory adapter with the same relevant semantics. The brief
  says so explicitly.
- **The README is the contract.** Tests only assert behavior that the brief
  promises.
- **Solutions are references, not requirements.** A different design that passes
  the tests is a valid answer.

## Requirements

- Docker 24+ and Compose v2, or Node.js 22.12+.
- ~500 MB of disk for the Docker image and dependencies.
- No API keys, cloud accounts, or external services.

## Contributing

New questions, clearer briefs, stronger tests, and reference solutions are all
welcome. Start with `CONTRIBUTING.md` and `AUTHORING.md`. Release history lives
in `CHANGELOG.md`; security reports should follow `SECURITY.md`.

Scaffold a new question with:

```bash
npm run new -- my-question "My Question" Medium 60 build "Backend,Concurrency"
```

## License

MIT. See `LICENSE`.

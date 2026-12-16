# __TITLE__

**__DIFFICULTY__ · __MINUTES__ minutes · __TYPE_LABEL__ · __TAGS_TEXT__**

TODO: one short story that explains the system, why it exists, and what makes the
problem interesting.

## What you are building

TODO: describe the service or component, the data model, and the two or three
constraints that make it non-trivial.

## Public API

```ts
// TODO: exact exported types, classes, and functions.
export function solve(input: string): string;
```

## Requirements

### Core behavior

- TODO: testable bullet points.
- TODO: define validation, ordering, boundaries, and error shapes.
- TODO: state the concurrency/idempotency semantics if relevant.

## Examples

```ts
solve("input"); // "output"
```

## Constraints

- Pure in-memory / SQLite / HTTP (pick one and delete the rest).
- No new dependencies.
- Clocks and IDs are injected.

## Running the tests

```bash
mc test __SLUG__
```

Reference solution: `mc test __SLUG__ --solution`.

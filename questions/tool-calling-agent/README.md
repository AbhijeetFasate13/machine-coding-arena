# Reliable Tool-Calling Agent

**Medium · 60 minutes · Build · LLM Agents, Tool Calling, Concurrency, Caching, Validation**

You are building the execution loop that sits between a language model and a set
of tools. The model is untrusted output: it can invent tools, send malformed
arguments, or ask for the same lookup three times. The tools are slow and flaky,
so the loop must run independent calls concurrently without exceeding a bound,
replay cached results, and stop cleanly when it runs out of budget.

## What you are building

Implement `AgentRunner` in `src/index.ts`. One call to `run(input)` drives a loop:

1. Send the current messages and the available tools to the injected `LlmClient`.
2. Validate the response. If it contains no tool calls, the run is complete.
3. Otherwise check the step and tool budgets, then execute the batch.
4. Append the assistant message and one tool message per call, and repeat.

The runner never calls a real model, never uses timers, and never touches the
network. Everything is injected, so the loop is fully deterministic.

## Public API

```ts
export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export type Message =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | { role: "assistant"; content: string | null; toolCalls: ToolCall[] }
  | { role: "tool"; toolCallId: string; content: string; isError: boolean };

export type ToolOutcome =
  | { status: "ok"; value: unknown }
  | { status: "error"; message: string };

export interface ToolDefinition {
  name: string;
  execute(args: Record<string, unknown>): unknown | Promise<unknown>;
}

export interface LlmRequest {
  step: number; // 1-based
  messages: Message[];
  tools: ToolDefinition[];
}

export interface LlmResponse {
  content: string | null;
  toolCalls: ToolCall[];
}

export interface LlmClient {
  complete(request: LlmRequest): LlmResponse | Promise<LlmResponse>;
}

export interface ToolOutcomeCache {
  get(key: string): ToolOutcome | undefined;
  set(key: string, outcome: ToolOutcome): void;
}

export interface AgentRunnerOptions {
  llm: LlmClient;
  cache?: ToolOutcomeCache;
}

export interface RunInput {
  messages: Message[];
  tools: ToolDefinition[];
  maxSteps: number;
  maxToolCalls: number;
  maxConcurrentTools: number;
}

export interface ToolExecution {
  callId: string;
  name: string;
  outcome: ToolOutcome;
  cached: boolean;
}

export interface TranscriptStep {
  step: number;
  assistant: { role: "assistant"; content: string | null; toolCalls: ToolCall[] };
  toolResults: ToolExecution[];
}

export type StopReason = "complete" | "max-steps" | "max-tool-calls";

export interface RunResult {
  finalMessage: { role: "assistant"; content: string | null; toolCalls: ToolCall[] };
  steps: TranscriptStep[];
  stopReason: StopReason;
  usage: { steps: number; toolCalls: number; cacheHits: number };
}

export class AgentProtocolError extends Error {}

export class AgentRunner {
  constructor(options: AgentRunnerOptions);
  run(input: RunInput): Promise<RunResult>;
}
```

## Requirements

### Protocol validation

- A response must be an object, `content` must be a string or `null`, and
  `toolCalls` must be an array. Violations throw `AgentProtocolError`.
- Calls are validated left to right. Per call: `id` must be a non-empty string,
  ids must be unique within the batch, `name` must be a non-empty string, the
  name must match a tool passed to `run`, and `arguments` must be a plain object
  (not `null`, not an array).
- Errors, in this order: `Duplicate tool call id: <id>`, `Unknown tool: <name>`,
  `Invalid arguments for tool <name>: expected an object`.
- The whole batch is validated before anything executes, so one bad call means
  no tool in that batch runs.

### Concurrency and ordering

- A batch executes with at most `maxConcurrentTools` tools in flight.
- `toolResults` preserves the order of `assistant.toolCalls`; completion order is
  irrelevant. The tool messages appended for the next model call use the same
  order.

### Caching

- The cache key is the tool name plus a stable serialization of the arguments:
  object keys are sorted at every depth, array order is preserved. Argument key
  order therefore never changes the key.
- Two calls with the same key in one run share one execution. The first record
  has `cached: false`, the repeat has `cached: true` and the same outcome.
- Only `ok` outcomes are written to the injected cache. An `error` outcome is
  returned to the model but never cached, so a later identical call executes the
  tool again.

### Budgets

- `maxSteps` is the maximum number of model calls; it must be at least 1.
- After a response is validated, the runner checks the step budget first: if the
  model requests tools on the last permitted step, nothing is executed and the
  run stops with `max-steps`.
- Next it checks the tool budget: a batch runs only if every call in it fits in
  the remaining `maxToolCalls`; otherwise nothing in that batch executes and the
  run stops with `max-tool-calls`. Budgets are never partially consumed.
- `maxToolCalls` counts every handled call, including cache hits and within-run
  repeats. `usage.steps`, `usage.toolCalls`, and `usage.cacheHits` report what
  happened.
- Every model call produces exactly one transcript step, including the final
  one. A step that stopped on a budget has an empty `toolResults`.

### Tool failures

- A thrown error or rejected promise becomes `{ status: "error", message }`,
  where `message` is `Error.message` or `String(error)`. The loop continues.
- The model receives one tool message per call: `JSON.stringify(value)` for
  success (`"null"` when the tool returns `undefined`), the error message for a
  failure, and `isError` tells them apart.

### Validation

- `messages` and `tools` must be arrays; each tool needs a non-empty unique name
  and an `execute` function. `maxSteps` and `maxConcurrentTools` must be positive
  integers; `maxToolCalls` must be a non-negative integer. Invalid values throw
  `TypeError` or `RangeError` before any model call.

## Examples

```ts
const llm: LlmClient = {
  complete({ messages }) {
    const last = messages[messages.length - 1];
    if (last.role === "tool") return { content: "21°C and clear.", toolCalls: [] };
    return {
      content: null,
      toolCalls: [{ id: "c1", name: "weather", arguments: { city: "Pune" } }],
    };
  },
};

const runner = new AgentRunner({ llm });
const result = await runner.run({
  messages: [{ role: "user", content: "Weather in Pune?" }],
  tools: [{ name: "weather", execute: ({ city }) => ({ city, tempC: 21 }) }],
  maxSteps: 4,
  maxToolCalls: 8,
  maxConcurrentTools: 2,
});

result.stopReason; // "complete"
result.steps[0].toolResults[0].outcome; // { status: "ok", value: { city: "Pune", tempC: 21 } }
result.finalMessage.content; // "21°C and clear."
```

## Constraints

- Pure in-memory and dependency-free.
- No timers, sleeps, network, or randomness.
- The cache is optional and injected; without it, only within-run reuse happens.
- Keep the public API exactly as specified — the tests import it directly.

## Running the tests

```bash
mc test tool-calling-agent
```

Reference solution: `mc test tool-calling-agent --solution`.

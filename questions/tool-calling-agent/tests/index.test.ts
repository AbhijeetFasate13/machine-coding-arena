import { describe, expect, it } from "vitest";
import {
  AgentProtocolError,
  AgentRunner,
  type LlmClient,
  type LlmRequest,
  type LlmResponse,
  type Message,
  type RunInput,
  type ToolCall,
  type ToolDefinition,
  type ToolOutcome,
  type ToolOutcomeCache,
} from "../src/index.js";

function call(
  id: string,
  name: string,
  args: Record<string, unknown> = {},
): ToolCall {
  return { id, name, arguments: args };
}

function scriptedLlm(responses: LlmResponse[]) {
  const requests: LlmRequest[] = [];
  let index = 0;
  const client: LlmClient = {
    complete(request) {
      requests.push({
        step: request.step,
        messages: request.messages.map((message) => ({ ...message })),
        tools: request.tools,
      });
      const response = responses[index];
      index += 1;
      if (!response) throw new Error("script exhausted");
      return response;
    },
  };
  return { client, requests };
}

function memoryCache(): ToolOutcomeCache & { entries: Map<string, ToolOutcome> } {
  const entries = new Map<string, ToolOutcome>();
  return {
    entries,
    get: (key) => entries.get(key),
    set: (key, outcome) => {
      entries.set(key, outcome);
    },
  };
}

function input(overrides: Partial<RunInput> & Pick<RunInput, "tools">): RunInput {
  return {
    messages: [{ role: "user", content: "go" }],
    maxSteps: 4,
    maxToolCalls: 8,
    maxConcurrentTools: 2,
    ...overrides,
  };
}

async function flush(times = 25): Promise<void> {
  for (let index = 0; index < times; index += 1) {
    await Promise.resolve();
  }
}

function controlledTool(name: string) {
  const started: Record<string, unknown>[] = [];
  const pending = new Map<string, () => void>();
  let active = 0;
  let peak = 0;
  const definition: ToolDefinition = {
    name,
    execute(args) {
      const id = String(args.id);
      started.push(args);
      active += 1;
      peak = Math.max(peak, active);
      return new Promise((resolve) => {
        pending.set(id, () => {
          active -= 1;
          pending.delete(id);
          resolve({ echo: id });
        });
      });
    },
  };
  return {
    definition,
    started,
    get peak() {
      return peak;
    },
    release(id: string) {
      const resolve = pending.get(id);
      if (!resolve) throw new Error(`no pending call: ${id}`);
      resolve();
    },
  };
}

function countingTool(name: string, run: (args: Record<string, unknown>) => unknown) {
  let calls = 0;
  const definition: ToolDefinition = {
    name,
    execute(args) {
      calls += 1;
      return run(args);
    },
  };
  return {
    definition,
    get calls() {
      return calls;
    },
  };
}

describe("AgentRunner — happy path and transcript", () => {
  it("runs a tool call and returns the final assistant message", async () => {
    const { client, requests } = scriptedLlm([
      { content: null, toolCalls: [call("c1", "weather", { city: "Pune" })] },
      { content: "21°C and clear.", toolCalls: [] },
    ]);
    const weather = countingTool("weather", (args) => ({
      city: args.city,
      tempC: 21,
    }));
    const runner = new AgentRunner({ llm: client });

    const result = await runner.run(input({ tools: [weather.definition] }));

    expect(result.stopReason).toBe("complete");
    expect(result.finalMessage).toEqual({
      role: "assistant",
      content: "21°C and clear.",
      toolCalls: [],
    });
    expect(result.steps).toHaveLength(2);
    expect(result.steps[0].toolResults).toEqual([
      {
        callId: "c1",
        name: "weather",
        outcome: { status: "ok", value: { city: "Pune", tempC: 21 } },
        cached: false,
      },
    ]);
    expect(result.steps[1].toolResults).toEqual([]);
    expect(result.usage).toEqual({ steps: 2, toolCalls: 1, cacheHits: 0 });
    expect(weather.calls).toBe(1);
    expect(requests.map((request) => request.step)).toEqual([1, 2]);
    expect(requests[0].messages.map((message) => message.role)).toEqual(["user"]);
    expect(requests[0].tools.map((tool) => tool.name)).toEqual(["weather"]);
    expect(requests[1].messages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "tool",
    ]);
    expect(requests[1].messages[2]).toMatchObject({
      role: "tool",
      toolCallId: "c1",
      isError: false,
      content: '{"city":"Pune","tempC":21}',
    });
  });

  it("tolerates an assistant response with null content", async () => {
    const { client } = scriptedLlm([{ content: null, toolCalls: [] }]);
    const runner = new AgentRunner({ llm: client });

    const result = await runner.run(input({ tools: [] }));

    expect(result.stopReason).toBe("complete");
    expect(result.finalMessage.content).toBeNull();
    expect(result.usage).toEqual({ steps: 1, toolCalls: 0, cacheHits: 0 });
  });
});

describe("AgentRunner — concurrency and ordering", () => {
  it("never exceeds maxConcurrentTools", async () => {
    const tool = controlledTool("lookup");
    const { client } = scriptedLlm([
      {
        content: null,
        toolCalls: [
          call("c1", "lookup", { id: "a" }),
          call("c2", "lookup", { id: "b" }),
          call("c3", "lookup", { id: "c" }),
        ],
      },
      { content: "done", toolCalls: [] },
    ]);
    const runner = new AgentRunner({ llm: client });

    const pending = runner.run(
      input({ tools: [tool.definition], maxConcurrentTools: 2 }),
    );
    await flush();

    expect(tool.started.map((args) => args.id)).toEqual(["a", "b"]);
    expect(tool.peak).toBe(2);

    tool.release("a");
    await flush();
    expect(tool.started.map((args) => args.id)).toEqual(["a", "b", "c"]);
    expect(tool.peak).toBe(2);

    tool.release("b");
    tool.release("c");
    const result = await pending;

    expect(result.usage.toolCalls).toBe(3);
    expect(result.steps[0].toolResults.map((entry) => entry.callId)).toEqual([
      "c1",
      "c2",
      "c3",
    ]);
  });

  it("keeps results in call order when tools finish out of order", async () => {
    const tool = controlledTool("lookup");
    const { client, requests } = scriptedLlm([
      {
        content: null,
        toolCalls: [
          call("c1", "lookup", { id: "a" }),
          call("c2", "lookup", { id: "b" }),
        ],
      },
      { content: "done", toolCalls: [] },
    ]);
    const runner = new AgentRunner({ llm: client });

    const pending = runner.run(
      input({ tools: [tool.definition], maxConcurrentTools: 2 }),
    );
    await flush();

    tool.release("b");
    await flush();
    tool.release("a");

    const result = await pending;
    expect(result.steps[0].toolResults).toEqual([
      {
        callId: "c1",
        name: "lookup",
        outcome: { status: "ok", value: { echo: "a" } },
        cached: false,
      },
      {
        callId: "c2",
        name: "lookup",
        outcome: { status: "ok", value: { echo: "b" } },
        cached: false,
      },
    ]);

    const toolMessages = requests[1].messages.filter(
      (message) => message.role === "tool",
    );
    expect(toolMessages.map((message) => message.toolCallId)).toEqual([
      "c1",
      "c2",
    ]);
  });
});

describe("AgentRunner — caching", () => {
  it("executes identical calls within a run once and marks the repeat cached", async () => {
    const tool = controlledTool("lookup");
    const { client } = scriptedLlm([
      {
        content: null,
        toolCalls: [
          call("c1", "lookup", { id: "a", query: "x" }),
          call("c2", "lookup", { query: "x", id: "a" }),
        ],
      },
      { content: "done", toolCalls: [] },
    ]);
    const runner = new AgentRunner({ llm: client });

    const pending = runner.run(input({ tools: [tool.definition] }));
    await flush();
    expect(tool.started).toHaveLength(1);

    tool.release("a");
    const result = await pending;

    expect(result.usage).toEqual({ steps: 2, toolCalls: 2, cacheHits: 1 });
    expect(result.steps[0].toolResults.map((entry) => entry.cached)).toEqual([
      false,
      true,
    ]);
    expect(result.steps[0].toolResults[0].outcome).toEqual(
      result.steps[0].toolResults[1].outcome,
    );
  });

  it("replays an injected cache across runs with a stable key", async () => {
    const cache = memoryCache();
    const tool = countingTool("lookup", (args) => ({ query: args.query }));

    const run = async (args: Record<string, unknown>) => {
      const { client } = scriptedLlm([
        { content: null, toolCalls: [call("c1", "lookup", args)] },
        { content: "done", toolCalls: [] },
      ]);
      const runner = new AgentRunner({ llm: client, cache });
      return runner.run(input({ tools: [tool.definition], maxSteps: 3 }));
    };

    const first = await run({ query: "x", page: 1 });
    const second = await run({ page: 1, query: "x" });

    expect(tool.calls).toBe(1);
    expect(first.usage.cacheHits).toBe(0);
    expect(second.usage.cacheHits).toBe(1);
    expect(second.steps[0].toolResults[0]).toEqual({
      callId: "c1",
      name: "lookup",
      outcome: { status: "ok", value: { query: "x" } },
      cached: true,
    });
  });

  it("does not cache failures", async () => {
    const cache = memoryCache();
    let attempts = 0;
    const definition: ToolDefinition = {
      name: "flaky",
      execute() {
        attempts += 1;
        throw new Error("boom");
      },
    };

    const runOnce = async () => {
      const { client } = scriptedLlm([
        { content: null, toolCalls: [call("c1", "flaky", {})] },
        { content: "done", toolCalls: [] },
      ]);
      return new AgentRunner({ llm: client, cache }).run(
        input({ tools: [definition], maxSteps: 3 }),
      );
    };

    const first = await runOnce();
    const second = await runOnce();

    expect(attempts).toBe(2);
    expect(cache.entries.size).toBe(0);
    expect(first.usage.cacheHits).toBe(0);
    expect(second.usage.cacheHits).toBe(0);
    expect(first.steps[0].toolResults[0]).toEqual({
      callId: "c1",
      name: "flaky",
      outcome: { status: "error", message: "boom" },
      cached: false,
    });
  });
});

describe("AgentRunner — protocol validation", () => {
  it("rejects an unknown tool before executing anything", async () => {
    const known = countingTool("known", () => "ok");
    const { client } = scriptedLlm([
      {
        content: null,
        toolCalls: [call("c1", "known"), call("c2", "missing")],
      },
    ]);
    const runner = new AgentRunner({ llm: client });

    const error: unknown = await runner
      .run(input({ tools: [known.definition] }))
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(AgentProtocolError);
    expect((error as Error).message).toBe("Unknown tool: missing");
    expect(known.calls).toBe(0);
  });

  it("rejects non-object arguments", async () => {
    const known = countingTool("known", () => "ok");
    const { client } = scriptedLlm([
      {
        content: null,
        toolCalls: [
          call("c1", "known", ["nope"] as unknown as Record<string, unknown>),
        ],
      },
    ]);
    const runner = new AgentRunner({ llm: client });

    await expect(runner.run(input({ tools: [known.definition] }))).rejects.toThrow(
      "Invalid arguments for tool known: expected an object",
    );
    expect(known.calls).toBe(0);
  });

  it("rejects duplicate call ids in one batch", async () => {
    const known = countingTool("known", () => "ok");
    const { client } = scriptedLlm([
      { content: null, toolCalls: [call("c1", "known"), call("c1", "known")] },
    ]);
    const runner = new AgentRunner({ llm: client });

    await expect(runner.run(input({ tools: [known.definition] }))).rejects.toThrow(
      /Duplicate tool call id: c1/,
    );
    expect(known.calls).toBe(0);
  });

  it("rejects a malformed toolCalls field", async () => {
    const { client } = scriptedLlm([
      {
        content: "hi",
        toolCalls: "nope" as unknown as ToolCall[],
      },
    ]);
    const runner = new AgentRunner({ llm: client });

    await expect(runner.run(input({ tools: [] }))).rejects.toThrow(
      AgentProtocolError,
    );
  });
});

describe("AgentRunner — failures and budgets", () => {
  it("returns a tool failure to the model and continues", async () => {
    const requests: LlmRequest[] = [];
    const llm: LlmClient = {
      complete(request) {
        requests.push(request);
        const last = request.messages[request.messages.length - 1];
        if (last.role === "tool") {
          return {
            content: last.isError ? `saw: ${last.content}` : "saw: success",
            toolCalls: [],
          };
        }
        return {
          content: null,
          toolCalls: [call("c1", "search", { q: "x" })],
        };
      },
    };
    const search: ToolDefinition = {
      name: "search",
      execute() {
        throw new Error("index offline");
      },
    };
    const runner = new AgentRunner({ llm });

    const result = await runner.run(input({ tools: [search] }));

    expect(result.stopReason).toBe("complete");
    expect(result.finalMessage.content).toBe("saw: index offline");
    expect(result.steps[0].toolResults[0]).toEqual({
      callId: "c1",
      name: "search",
      outcome: { status: "error", message: "index offline" },
      cached: false,
    });
    expect(requests[1].messages[2]).toMatchObject({
      role: "tool",
      toolCallId: "c1",
      isError: true,
      content: "index offline",
    });
  });

  it("stops on max-steps without executing the last batch", async () => {
    const tool = countingTool("lookup", () => "ok");
    const { client, requests } = scriptedLlm([
      { content: null, toolCalls: [call("c1", "lookup")] },
      { content: null, toolCalls: [call("c2", "lookup")] },
      { content: "never", toolCalls: [] },
    ]);
    const runner = new AgentRunner({ llm: client });

    const result = await runner.run(
      input({ tools: [tool.definition], maxSteps: 2 }),
    );

    expect(result.stopReason).toBe("max-steps");
    expect(result.steps).toHaveLength(2);
    expect(result.steps[1].toolResults).toEqual([]);
    expect(result.finalMessage.toolCalls.map((entry) => entry.id)).toEqual(["c2"]);
    expect(result.usage).toEqual({ steps: 2, toolCalls: 1, cacheHits: 0 });
    expect(tool.calls).toBe(1);
    expect(requests).toHaveLength(2);
  });

  it("stops before a batch that would exceed maxToolCalls", async () => {
    const tool = countingTool("lookup", () => "ok");
    const { client } = scriptedLlm([
      {
        content: null,
        toolCalls: [
          call("c1", "lookup"),
          call("c2", "lookup"),
          call("c3", "lookup"),
        ],
      },
    ]);
    const runner = new AgentRunner({ llm: client });

    const result = await runner.run(
      input({ tools: [tool.definition], maxToolCalls: 2, maxSteps: 4 }),
    );

    expect(result.stopReason).toBe("max-tool-calls");
    expect(result.steps).toHaveLength(1);
    expect(result.steps[0].toolResults).toEqual([]);
    expect(result.usage).toEqual({ steps: 1, toolCalls: 0, cacheHits: 0 });
    expect(tool.calls).toBe(0);
  });

  it("stops when a later batch no longer fits the tool budget", async () => {
    const tool = countingTool("lookup", () => "ok");
    const { client } = scriptedLlm([
      {
        content: null,
        toolCalls: [call("c1", "lookup", { id: "a" }), call("c2", "lookup", { id: "b" })],
      },
      { content: null, toolCalls: [call("c3", "lookup", { id: "c" })] },
    ]);
    const runner = new AgentRunner({ llm: client });

    const result = await runner.run(
      input({ tools: [tool.definition], maxToolCalls: 2, maxSteps: 5 }),
    );

    expect(result.stopReason).toBe("max-tool-calls");
    expect(result.usage).toEqual({ steps: 2, toolCalls: 2, cacheHits: 0 });
    expect(tool.calls).toBe(2);
    expect(result.steps[0].toolResults).toHaveLength(2);
    expect(result.steps[1].toolResults).toEqual([]);
  });
});

describe("AgentRunner — input validation and determinism", () => {
  it("validates run options and tool definitions", async () => {
    const { client } = scriptedLlm([]);
    const runner = new AgentRunner({ llm: client });
    const tool = countingTool("noop", () => null);
    const base = input({ tools: [tool.definition] });

    await expect(runner.run({ ...base, maxSteps: 0 })).rejects.toThrow(RangeError);
    await expect(runner.run({ ...base, maxToolCalls: -1 })).rejects.toThrow(
      RangeError,
    );
    await expect(runner.run({ ...base, maxConcurrentTools: 0 })).rejects.toThrow(
      RangeError,
    );
    await expect(
      runner.run({ ...base, messages: "hi" as unknown as Message[] }),
    ).rejects.toThrow(TypeError);
    await expect(
      runner.run({ ...base, tools: [tool.definition, tool.definition] }),
    ).rejects.toThrow(/Duplicate tool name: noop/);

    expect(
      () => new AgentRunner({ llm: {} as unknown as LlmClient }),
    ).toThrow(TypeError);
  });

  it("produces identical transcripts for identical scripts", async () => {
    const build = () => {
      const { client } = scriptedLlm([
        {
          content: null,
          toolCalls: [call("c1", "sum", { a: 1, b: 2 }), call("c2", "echo", { v: "x" })],
        },
        { content: "total 3", toolCalls: [] },
      ]);
      return new AgentRunner({ llm: client });
    };
    const tools: ToolDefinition[] = [
      { name: "sum", execute: ({ a, b }) => Number(a) + Number(b) },
      { name: "echo", execute: ({ v }) => v },
    ];
    const options = input({ tools, maxConcurrentTools: 2 });

    const first = await build().run(options);
    const second = await build().run(options);

    expect(second).toEqual(first);
  });
});

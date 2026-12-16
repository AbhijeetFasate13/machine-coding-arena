export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface SystemMessage {
  role: "system";
  content: string;
}

export interface UserMessage {
  role: "user";
  content: string;
}

export interface AssistantMessage {
  role: "assistant";
  content: string | null;
  toolCalls: ToolCall[];
}

export interface ToolMessage {
  role: "tool";
  toolCallId: string;
  content: string;
  isError: boolean;
}

export type Message = SystemMessage | UserMessage | AssistantMessage | ToolMessage;

export type ToolOutcome =
  | { status: "ok"; value: unknown }
  | { status: "error"; message: string };

export interface ToolDefinition {
  name: string;
  execute(args: Record<string, unknown>): unknown | Promise<unknown>;
}

export interface LlmRequest {
  step: number;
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
  assistant: AssistantMessage;
  toolResults: ToolExecution[];
}

export type StopReason = "complete" | "max-steps" | "max-tool-calls";

export interface RunUsage {
  steps: number;
  toolCalls: number;
  cacheHits: number;
}

export interface RunResult {
  finalMessage: AssistantMessage;
  steps: TranscriptStep[];
  stopReason: StopReason;
  usage: RunUsage;
}

export class AgentProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AgentProtocolError";
  }
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableStringify(entry)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const entries = keys.map(
    (key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`,
  );
  return `{${entries.join(",")}}`;
}

function cacheKey(name: string, args: Record<string, unknown>): string {
  return `${name}:${stableStringify(args)}`;
}

function stringifyValue(value: unknown): string {
  const json = JSON.stringify(value);
  return json === undefined ? "null" : json;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function validateRunInput(input: RunInput): ToolDefinition[] {
  if (!input || typeof input !== "object") {
    throw new TypeError("run input must be an object");
  }
  if (!Array.isArray(input.messages)) {
    throw new TypeError("messages must be an array");
  }
  if (!Array.isArray(input.tools)) {
    throw new TypeError("tools must be an array");
  }
  if (!Number.isInteger(input.maxSteps) || input.maxSteps < 1) {
    throw new RangeError("maxSteps must be a positive integer");
  }
  if (!Number.isInteger(input.maxToolCalls) || input.maxToolCalls < 0) {
    throw new RangeError("maxToolCalls must be a non-negative integer");
  }
  if (!Number.isInteger(input.maxConcurrentTools) || input.maxConcurrentTools < 1) {
    throw new RangeError("maxConcurrentTools must be a positive integer");
  }

  const names = new Set<string>();
  for (const tool of input.tools) {
    if (
      !tool ||
      typeof tool !== "object" ||
      typeof tool.name !== "string" ||
      tool.name.length === 0 ||
      typeof tool.execute !== "function"
    ) {
      throw new TypeError("each tool needs a non-empty name and an execute function");
    }
    if (names.has(tool.name)) {
      throw new RangeError(`Duplicate tool name: ${tool.name}`);
    }
    names.add(tool.name);
  }
  return input.tools;
}

function readResponse(response: LlmResponse): {
  content: string | null;
  toolCalls: unknown;
} {
  if (!response || typeof response !== "object") {
    throw new AgentProtocolError("LLM response must be an object");
  }
  const content = (response as { content?: unknown }).content ?? null;
  if (content !== null && typeof content !== "string") {
    throw new AgentProtocolError("LLM response content must be a string or null");
  }
  const toolCalls = (response as { toolCalls?: unknown }).toolCalls ?? [];
  return { content, toolCalls };
}

function validateToolCalls(
  raw: unknown,
  tools: Map<string, ToolDefinition>,
): ToolCall[] {
  if (!Array.isArray(raw)) {
    throw new AgentProtocolError("LLM response toolCalls must be an array");
  }

  const seen = new Set<string>();
  const calls: ToolCall[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new AgentProtocolError("tool call must be an object");
    }
    const call = entry as Record<string, unknown>;

    const id = call.id;
    if (typeof id !== "string" || id.length === 0) {
      throw new AgentProtocolError("tool call id must be a non-empty string");
    }
    if (seen.has(id)) {
      throw new AgentProtocolError(`Duplicate tool call id: ${id}`);
    }
    seen.add(id);

    const name = call.name;
    if (typeof name !== "string" || name.length === 0) {
      throw new AgentProtocolError("tool call name must be a non-empty string");
    }
    if (!tools.has(name)) {
      throw new AgentProtocolError(`Unknown tool: ${name}`);
    }

    const args = call.arguments;
    if (!args || typeof args !== "object" || Array.isArray(args)) {
      throw new AgentProtocolError(
        `Invalid arguments for tool ${name}: expected an object`,
      );
    }

    calls.push({
      id,
      name,
      arguments: { ...(args as Record<string, unknown>) },
    });
  }
  return calls;
}

function toToolMessage(execution: ToolExecution): ToolMessage {
  const outcome = execution.outcome;
  return {
    role: "tool",
    toolCallId: execution.callId,
    content: outcome.status === "ok" ? stringifyValue(outcome.value) : outcome.message,
    isError: outcome.status === "error",
  };
}

export class AgentRunner {
  private readonly llm: LlmClient;
  private readonly cache: ToolOutcomeCache | undefined;

  constructor(options: AgentRunnerOptions) {
    if (!options || typeof options !== "object") {
      throw new TypeError("options must be an object");
    }
    if (!options.llm || typeof options.llm.complete !== "function") {
      throw new TypeError("options.llm must expose a complete function");
    }
    if (
      options.cache !== undefined &&
      (typeof options.cache.get !== "function" ||
        typeof options.cache.set !== "function")
    ) {
      throw new TypeError("options.cache must expose get and set functions");
    }
    this.llm = options.llm;
    this.cache = options.cache;
  }

  async run(input: RunInput): Promise<RunResult> {
    const tools = validateRunInput(input);
    const toolMap = new Map(tools.map((tool) => [tool.name, tool]));
    const messages: Message[] = input.messages.map((message) => ({ ...message }));
    const steps: TranscriptStep[] = [];
    const usage: RunUsage = { steps: 0, toolCalls: 0, cacheHits: 0 };
    const replay = new Map<string, Promise<ToolOutcome>>();

    while (usage.steps < input.maxSteps) {
      const step = usage.steps + 1;
      const response = await this.llm.complete({
        step,
        messages: messages.map((message) => ({ ...message })),
        tools: [...tools],
      });
      usage.steps = step;

      const { content, toolCalls: rawCalls } = readResponse(response);
      const toolCalls = validateToolCalls(rawCalls, toolMap);
      const assistant: AssistantMessage = { role: "assistant", content, toolCalls };

      if (toolCalls.length === 0) {
        steps.push({ step, assistant, toolResults: [] });
        return { finalMessage: assistant, steps, stopReason: "complete", usage };
      }

      if (usage.steps >= input.maxSteps) {
        steps.push({ step, assistant, toolResults: [] });
        return { finalMessage: assistant, steps, stopReason: "max-steps", usage };
      }

      if (usage.toolCalls + toolCalls.length > input.maxToolCalls) {
        steps.push({ step, assistant, toolResults: [] });
        return {
          finalMessage: assistant,
          steps,
          stopReason: "max-tool-calls",
          usage,
        };
      }

      messages.push(assistant);
      const toolResults = await this.executeBatch(
        toolCalls,
        toolMap,
        replay,
        usage,
        input.maxConcurrentTools,
      );
      usage.toolCalls += toolCalls.length;
      for (const execution of toolResults) {
        messages.push(toToolMessage(execution));
      }
      steps.push({ step, assistant, toolResults });
    }

    const last = steps[steps.length - 1]?.assistant;
    if (!last) {
      throw new Error("AgentRunner.run produced no transcript");
    }
    return { finalMessage: last, steps, stopReason: "max-steps", usage };
  }

  private async executeBatch(
    calls: ToolCall[],
    tools: Map<string, ToolDefinition>,
    replay: Map<string, Promise<ToolOutcome>>,
    usage: RunUsage,
    limit: number,
  ): Promise<ToolExecution[]> {
    const results: ToolExecution[] = new Array(calls.length);
    let next = 0;

    const worker = async (): Promise<void> => {
      while (next < calls.length) {
        const index = next;
        next += 1;
        results[index] = await this.executeOne(calls[index], tools, replay, usage);
      }
    };

    const workers = Array.from(
      { length: Math.min(limit, calls.length) },
      () => worker(),
    );
    await Promise.all(workers);
    return results;
  }

  private async executeOne(
    call: ToolCall,
    tools: Map<string, ToolDefinition>,
    replay: Map<string, Promise<ToolOutcome>>,
    usage: RunUsage,
  ): Promise<ToolExecution> {
    const key = cacheKey(call.name, call.arguments);
    let pending = replay.get(key);
    let cached = true;

    if (!pending) {
      const stored = this.cache?.get(key);
      if (stored) {
        pending = Promise.resolve(stored);
      } else {
        cached = false;
        const tool = tools.get(call.name);
        if (!tool) {
          throw new AgentProtocolError(`Unknown tool: ${call.name}`);
        }
        pending = (async (): Promise<ToolOutcome> => {
          try {
            return { status: "ok", value: await tool.execute(call.arguments) };
          } catch (error) {
            return { status: "error", message: errorMessage(error) };
          }
        })();
      }
      replay.set(key, pending);
    }

    const outcome = await pending;
    if (outcome.status === "error") {
      replay.delete(key);
    } else if (!cached) {
      this.cache?.set(key, outcome);
    }
    if (cached) {
      usage.cacheHits += 1;
    }

    return { callId: call.id, name: call.name, outcome, cached };
  }
}

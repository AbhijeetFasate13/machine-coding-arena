export interface ToolCall {
  /** Identifier supplied by the model. Results are reported under this id. */
  id: string;
  /** Name of a tool that was passed to `run`. */
  name: string;
  /** JSON-like arguments object. */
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
  /** 1-based index of this model call within the run. */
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
  /** Maximum number of model calls. Must be a positive integer. */
  maxSteps: number;
  /** Maximum number of tool calls handled, including cache replays. */
  maxToolCalls: number;
  /** Maximum number of tools executing at the same time. */
  maxConcurrentTools: number;
}

export interface ToolExecution {
  callId: string;
  name: string;
  outcome: ToolOutcome;
  /** True when the outcome was replayed from a cache or an identical call. */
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

export class AgentRunner {
  private readonly llm: LlmClient;
  private readonly cache: ToolOutcomeCache | undefined;

  constructor(options: AgentRunnerOptions) {
    this.llm = options.llm;
    this.cache = options.cache;
  }

  async run(_input: RunInput): Promise<RunResult> {
    throw new Error("Not implemented: AgentRunner.run");
  }
}

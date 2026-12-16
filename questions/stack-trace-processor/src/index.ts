export interface StackEvent {
  type: "start" | "end";
  frame: string;
  depth: number;
  sampleIndex: number;
}

export interface ProcessorOptions {
  /** Consecutive identical samples required to confirm a stack. Default 2. */
  confirmations?: number;
}

export interface ProcessorSnapshot {
  confirmed: string[];
  pending: string[] | null;
  pendingCount: number;
  sampleIndex: number;
}

export class StackTraceProcessor {
  constructor(_options: ProcessorOptions = {}) {
    throw new Error("Not implemented: StackTraceProcessor");
  }

  push(_frames: string[]): StackEvent[] {
    throw new Error("Not implemented: push");
  }

  flush(): StackEvent[] {
    throw new Error("Not implemented: flush");
  }

  snapshot(): ProcessorSnapshot {
    throw new Error("Not implemented: snapshot");
  }

  static restore(_snapshot: ProcessorSnapshot, _options?: ProcessorOptions): StackTraceProcessor {
    throw new Error("Not implemented: restore");
  }
}

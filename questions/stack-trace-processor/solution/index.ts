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

function sameStack(a: string[] | undefined, b: string[]): boolean {
  if (!a || a.length !== b.length) return false;
  return a.every((frame, index) => frame === b[index]);
}

function validateFrames(frames: string[]): void {
  if (!Array.isArray(frames)) throw new TypeError("frames must be an array");
  for (const frame of frames) {
    if (typeof frame !== "string" || frame.trim().length === 0) {
      throw new TypeError("frames must be non-empty strings");
    }
  }
}

export class StackTraceProcessor {
  private readonly confirmations: number;
  private confirmed: string[] = [];
  private pending: string[] | null = null;
  private pendingCount = 0;
  private sampleIndex = 0; // index the next sample will have

  constructor(options: ProcessorOptions = {}) {
    const confirmations = options.confirmations ?? 2;
    if (!Number.isInteger(confirmations) || confirmations <= 0) {
      throw new RangeError("confirmations must be a positive integer");
    }
    this.confirmations = confirmations;
  }

  push(frames: string[]): StackEvent[] {
    validateFrames(frames);
    const index = this.sampleIndex;
    this.sampleIndex += 1;

    if (sameStack(this.pending ?? undefined, frames)) {
      this.pendingCount += 1;
    } else if (sameStack(this.confirmed, frames) && this.pending === null) {
      return [];
    } else {
      this.pending = [...frames];
      this.pendingCount = 1;
    }

    if (this.pendingCount >= this.confirmations) {
      return this.transitionTo(this.pending!, index);
    }
    return [];
  }

  flush(): StackEvent[] {
    const index = this.sampleIndex;
    const events: StackEvent[] = [];
    if (this.pending !== null && !sameStack(this.confirmed, this.pending)) {
      events.push(...this.transitionTo(this.pending, index));
    }
    // Close every still-open frame, deepest first.
    for (let depth = this.confirmed.length - 1; depth >= 0; depth -= 1) {
      events.push({ type: "end", frame: this.confirmed[depth]!, depth, sampleIndex: index });
    }
    this.confirmed = [];
    this.pending = null;
    this.pendingCount = 0;
    return events;
  }

  snapshot(): ProcessorSnapshot {
    return {
      confirmed: [...this.confirmed],
      pending: this.pending ? [...this.pending] : null,
      pendingCount: this.pendingCount,
      sampleIndex: this.sampleIndex,
    };
  }

  static restore(snapshot: ProcessorSnapshot, options: ProcessorOptions = {}): StackTraceProcessor {
    if (!snapshot || typeof snapshot !== "object") throw new TypeError("snapshot must be an object");
    if (!Array.isArray(snapshot.confirmed)) throw new TypeError("snapshot.confirmed must be an array");
    validateFrames(snapshot.confirmed);
    if (snapshot.pending !== null) {
      if (!Array.isArray(snapshot.pending)) throw new TypeError("snapshot.pending must be an array or null");
      validateFrames(snapshot.pending);
    }
    if (!Number.isInteger(snapshot.pendingCount) || snapshot.pendingCount < 0) {
      throw new RangeError("snapshot.pendingCount must be a non-negative integer");
    }
    if (!Number.isInteger(snapshot.sampleIndex) || snapshot.sampleIndex < 0) {
      throw new RangeError("snapshot.sampleIndex must be a non-negative integer");
    }
    const processor = new StackTraceProcessor(options);
    processor.confirmed = [...snapshot.confirmed];
    processor.pending = snapshot.pending ? [...snapshot.pending] : null;
    processor.pendingCount = snapshot.pendingCount;
    processor.sampleIndex = snapshot.sampleIndex;
    return processor;
  }

  private transitionTo(next: string[], index: number): StackEvent[] {
    const events: StackEvent[] = [];
    let prefix = 0;
    while (
      prefix < this.confirmed.length &&
      prefix < next.length &&
      this.confirmed[prefix] === next[prefix]
    ) {
      prefix += 1;
    }
    for (let depth = this.confirmed.length - 1; depth >= prefix; depth -= 1) {
      events.push({ type: "end", frame: this.confirmed[depth]!, depth, sampleIndex: index });
    }
    for (let depth = prefix; depth < next.length; depth += 1) {
      events.push({ type: "start", frame: next[depth]!, depth, sampleIndex: index });
    }
    this.confirmed = [...next];
    this.pending = null;
    this.pendingCount = 0;
    return events;
  }
}

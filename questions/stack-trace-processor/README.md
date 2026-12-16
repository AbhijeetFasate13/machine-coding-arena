# Streaming Stack Trace Processor

**Medium · 60 minutes · Build · Stream Processing, State Management, Lazy Evaluation, Compression, Snapshots**

A profiler samples call stacks continuously. Raw samples are noisy: frames
flicker in and out. The processor turns the stream into clean `start`/`end`
events by only trusting stacks it sees repeatedly in a row.

## What you are building

Implement `StackTraceProcessor` in `src/index.ts`.

## Public API

```ts
export interface StackEvent {
  type: "start" | "end";
  frame: string;
  depth: number;
  sampleIndex: number;
}
export interface ProcessorOptions { confirmations?: number } // default 2
export interface ProcessorSnapshot {
  confirmed: string[];
  pending: string[] | null;
  pendingCount: number;
  sampleIndex: number;
}
export class StackTraceProcessor {
  constructor(options?: ProcessorOptions);
  push(frames: string[]): StackEvent[];
  flush(): StackEvent[];
  snapshot(): ProcessorSnapshot;
  static restore(snapshot: ProcessorSnapshot, options?: ProcessorOptions): StackTraceProcessor;
}
```

## Requirements

- Frames are stacks from the root (index 0) down; each frame is a non-empty
  string (`TypeError` otherwise). Empty arrays are valid (idle thread).
- Samples are indexed from 0 in arrival order. A stack becomes **confirmed**
  after `confirmations` consecutive identical samples. Any different sample
  resets the pending count.
- On confirmation, diff against the previously confirmed stack by longest
  common prefix: emit `end` events for the old suffix deepest-first, then
  `start` events for the new suffix shallowest-first. `depth` is the frame's
  index; `sampleIndex` is the confirming sample's index. Identical
  re-confirmation emits nothing.
- `flush()` confirms the pending stack immediately (even below the threshold),
  then emits `end` events for every open frame, deepest first, stamped with
  the next sample index. Flushing an idle (or empty) processor returns `[]`.
- `snapshot()` returns detached copies of confirmed/pending/count/index.
  `restore()` rebuilds an equivalent processor (options may override
  `confirmations`) and validates its input.
- `confirmations` must be a positive integer (`RangeError`).

## Examples

```ts
const p = new StackTraceProcessor();
p.push(["main", "a"]); // []
p.push(["main", "a"]); // [start main@0 #1, start a@1 #1]
p.push(["main", "a", "deep"]); // []
p.push(["main", "a", "deep"]); // [start deep@2 #3]
p.flush(); // [end deep@2, end a@1, end main@0]
```

## Constraints

- Pure in-memory streaming state; no stored history beyond the snapshot;
  no dependencies.

## Running the tests

```bash
mc test stack-trace-processor
```

Reference solution: `mc test stack-trace-processor --solution`.

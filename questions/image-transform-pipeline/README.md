# Image Transform Pipeline

**Medium · 45 minutes · Build · Concurrency, Task Scheduling, Memory Management, Failure Isolation**

An image service receives transform jobs (invert, grayscale, …) faster than it
can run them. The pipeline must bound concurrent work, admit jobs fairly,
isolate failures, and apply backpressure instead of growing memory without
limit.

## What you are building

Implement `ImagePipeline`, `validateImage`, `invert`, and `grayscale` in
`src/index.ts`. Images are plain RGBA records; transforms are injected
functions, so the pipeline is testable without real image work.

## Public API

```ts
export interface RgbaImage { width: number; height: number; data: number[] }
export type Transform = (image: RgbaImage) => RgbaImage | Promise<RgbaImage>;
export interface PipelineOptions {
  transform: Transform;
  concurrency?: number; // default 2
  maxQueue?: number; // default 16, waiting jobs only
}
export interface JobResult { id: number; image: RgbaImage }
export function validateImage(image: RgbaImage): void;
export function invert(image: RgbaImage): RgbaImage;
export function grayscale(image: RgbaImage): RgbaImage;
export class ImagePipeline {
  constructor(options: PipelineOptions);
  submit(image: RgbaImage): Promise<JobResult>;
  getPendingCount(): number;
  close(): Promise<void>;
}
```

## Requirements

- `validateImage`: width/height positive integers; `data` length exactly
  `width*height*4`; every channel an integer 0–255. `TypeError` for non-object
  input, `RangeError` for bad values.
- `invert`: RGB channels become `255 - v`, alpha unchanged, input not mutated.
- `grayscale`: each pixel becomes
  `round(0.299R + 0.587G + 0.114B)` in all three channels, alpha unchanged.
- Pipeline:
  - Job ids are assigned sequentially from 1 in submission order; each
    `submit` promise resolves with its own `{ id, image }` (completion order
    may differ from submission order).
  - At most `concurrency` transforms run at once; waiting jobs start in FIFO
    submission order.
  - Backpressure: if `maxQueue` jobs are already waiting (a job that can start
    immediately does not count), `submit` rejects with an error mentioning
    `queue full`.
  - Failure isolation: a throwing/rejecting transform (or invalid output)
    rejects only that job's promise; later jobs still run.
  - Invalid input images reject the submit promise.
  - `getPendingCount()` returns waiting + running jobs.
  - `close()` stops admission (later submits reject mentioning `closed`),
    waits until all accepted jobs settle, then resolves.
  - Constructor validates: transform is a function (`TypeError`),
    `concurrency` a positive integer and `maxQueue` a non-negative integer
    (`RangeError`).

## Examples

```ts
const pipeline = new ImagePipeline({ transform: invert, concurrency: 2 });
const { id, image } = await pipeline.submit({ width: 1, height: 1, data: [10, 20, 30, 40] });
// id: 1, image.data: [245, 235, 225, 40]
await pipeline.close();
```

## Constraints

- No dependencies, no real timers required by the design (transforms may be
  async; ordering is by submission, not sleeps).

## Running the tests

```bash
mc test image-transform-pipeline
```

Reference solution: `mc test image-transform-pipeline --solution`.

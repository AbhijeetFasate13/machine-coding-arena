export interface RgbaImage {
  width: number;
  height: number;
  /** RGBA channels, length width*height*4, integers 0..255. */
  data: number[];
}

export type Transform = (image: RgbaImage) => RgbaImage | Promise<RgbaImage>;

export interface PipelineOptions {
  transform: Transform;
  concurrency?: number;
  maxQueue?: number;
}

export interface JobResult {
  id: number;
  image: RgbaImage;
}

export function validateImage(image: RgbaImage): void {
  if (!image || typeof image !== "object") throw new TypeError("image must be an object");
  if (!Number.isInteger(image.width) || image.width <= 0) {
    throw new RangeError("width must be a positive integer");
  }
  if (!Number.isInteger(image.height) || image.height <= 0) {
    throw new RangeError("height must be a positive integer");
  }
  if (!Array.isArray(image.data) || image.data.length !== image.width * image.height * 4) {
    throw new RangeError("data length must be width*height*4");
  }
  for (const value of image.data) {
    if (!Number.isInteger(value) || value < 0 || value > 255) {
      throw new RangeError("data values must be integers between 0 and 255");
    }
  }
}

export function invert(image: RgbaImage): RgbaImage {
  validateImage(image);
  const data = image.data.map((value, index) => (index % 4 === 3 ? value : 255 - value));
  return { width: image.width, height: image.height, data };
}

export function grayscale(image: RgbaImage): RgbaImage {
  validateImage(image);
  const data = [...image.data];
  for (let i = 0; i < data.length; i += 4) {
    const lum = Math.round(0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!);
    data[i] = lum;
    data[i + 1] = lum;
    data[i + 2] = lum;
  }
  return { width: image.width, height: image.height, data };
}

interface Job {
  id: number;
  image: RgbaImage;
  resolve: (result: JobResult) => void;
  reject: (error: unknown) => void;
}

export class ImagePipeline {
  private readonly transform: Transform;
  private readonly concurrency: number;
  private readonly maxQueue: number;
  private readonly waiting: Job[] = [];
  private running = 0;
  private nextId = 1;
  private closed = false;
  private drainWaiters: Array<() => void> = [];

  constructor(options: PipelineOptions) {
    if (!options || typeof options !== "object") throw new TypeError("options must be an object");
    if (typeof options.transform !== "function") throw new TypeError("transform must be a function");
    const concurrency = options.concurrency ?? 2;
    if (!Number.isInteger(concurrency) || concurrency <= 0) {
      throw new RangeError("concurrency must be a positive integer");
    }
    const maxQueue = options.maxQueue ?? 16;
    if (!Number.isInteger(maxQueue) || maxQueue < 0) {
      throw new RangeError("maxQueue must be a non-negative integer");
    }
    this.transform = options.transform;
    this.concurrency = concurrency;
    this.maxQueue = maxQueue;
  }

  submit(image: RgbaImage): Promise<JobResult> {
    if (this.closed) return Promise.reject(new Error("pipeline is closed"));
    try {
      validateImage(image);
    } catch (error) {
      return Promise.reject(error);
    }
    const canStartNow = this.running < this.concurrency && this.waiting.length === 0;
    if (!canStartNow && this.waiting.length >= this.maxQueue) {
      return Promise.reject(new Error("queue full"));
    }
    const id = this.nextId++;
    return new Promise<JobResult>((resolve, reject) => {
      this.waiting.push({ id, image, resolve, reject });
      this.pump();
    });
  }

  getPendingCount(): number {
    return this.waiting.length + this.running;
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.getPendingCount() === 0) return;
    await new Promise<void>((resolve) => this.drainWaiters.push(resolve));
  }

  private pump(): void {
    while (this.running < this.concurrency && this.waiting.length > 0) {
      const job = this.waiting.shift()!;
      this.running += 1;
      void this.run(job);
    }
  }

  private async run(job: Job): Promise<void> {
    try {
      const output = await this.transform(job.image);
      validateImage(output);
      job.resolve({ id: job.id, image: output });
    } catch (error) {
      job.reject(error);
    } finally {
      this.running -= 1;
      this.pump();
      if (this.getPendingCount() === 0 && this.drainWaiters.length > 0) {
        const waiters = this.drainWaiters.splice(0);
        for (const waiter of waiters) waiter();
      }
    }
  }
}

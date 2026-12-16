import { describe, expect, it } from "vitest";
import {
  grayscale,
  ImagePipeline,
  invert,
  validateImage,
  type RgbaImage,
} from "../src/index.js";

const img = (...data: number[]): RgbaImage => ({ width: 1, height: 1, data });

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("built-in transforms", () => {
  it("invert flips RGB and keeps alpha", () => {
    expect(invert(img(10, 20, 30, 40))).toEqual(img(245, 235, 225, 40));
  });

  it("grayscale uses luminance weights and keeps alpha", () => {
    expect(grayscale(img(255, 0, 0, 128))).toEqual(img(76, 76, 76, 128));
    expect(grayscale(img(0, 255, 0, 255))).toEqual(img(150, 150, 150, 255));
  });

  it("does not mutate the input image", () => {
    const input = img(10, 20, 30, 40);
    invert(input);
    grayscale(input);
    expect(input.data).toEqual([10, 20, 30, 40]);
  });

  it("validates image shape", () => {
    expect(() => validateImage(img(1, 2, 3))).toThrow(RangeError);
    expect(() => validateImage({ width: 0, height: 1, data: [] })).toThrow(RangeError);
    expect(() => validateImage(img(0, 0, 0, 256))).toThrow(RangeError);
    expect(() => validateImage(img(0, 0, 0, 1.5))).toThrow(RangeError);
    expect(() => validateImage(null as never)).toThrow(TypeError);
  });
});

describe("ImagePipeline", () => {
  it("runs jobs and resolves with submission ids", async () => {
    const pipeline = new ImagePipeline({ transform: invert });
    const first = await pipeline.submit(img(0, 0, 0, 255));
    const second = await pipeline.submit(img(255, 255, 255, 255));
    expect(first).toEqual({ id: 1, image: img(255, 255, 255, 255) });
    expect(second.id).toBe(2);
    expect(pipeline.getPendingCount()).toBe(0);
  });

  it("validates options", () => {
    expect(() => new ImagePipeline({ transform: null as never })).toThrow(TypeError);
    expect(() => new ImagePipeline({ transform: invert, concurrency: 0 })).toThrow(RangeError);
    expect(() => new ImagePipeline({ transform: invert, maxQueue: -1 })).toThrow(RangeError);
  });

  it("rejects invalid images without consuming a job id slot visibly", async () => {
    const pipeline = new ImagePipeline({ transform: invert });
    await expect(pipeline.submit(img(1, 2, 3))).rejects.toThrow(RangeError);
    const ok = await pipeline.submit(img(0, 0, 0, 255));
    expect(ok.image.data).toEqual([255, 255, 255, 255]);
  });

  it("enforces the concurrency bound", async () => {
    const gate = deferred();
    let active = 0;
    let maxActive = 0;
    const pipeline = new ImagePipeline({
      concurrency: 2,
      transform: async (image) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await gate.promise;
        active -= 1;
        return image;
      },
    });
    const jobs = Array.from({ length: 5 }, () => pipeline.submit(img(1, 2, 3, 4)));
    await Promise.resolve();
    expect(maxActive).toBe(2);
    expect(pipeline.getPendingCount()).toBe(5);
    gate.resolve();
    const results = await Promise.all(jobs);
    expect(results.map((r) => r.id)).toEqual([1, 2, 3, 4, 5]);
    expect(maxActive).toBe(2);
  });

  it("admits jobs FIFO", async () => {
    const started: number[] = [];
    const gate = deferred();
    let calls = 0;
    const pipeline = new ImagePipeline({
      concurrency: 1,
      transform: async (image) => {
        calls += 1;
        started.push(image.data[0]!);
        if (calls === 1) await gate.promise;
        return image;
      },
    });
    const jobs = [pipeline.submit(img(10, 0, 0, 255)), pipeline.submit(img(20, 0, 0, 255)), pipeline.submit(img(30, 0, 0, 255))];
    await Promise.resolve();
    expect(started).toEqual([10]);
    gate.resolve();
    await Promise.all(jobs);
    expect(started).toEqual([10, 20, 30]);
  });

  it("isolates failures: one bad job rejects while others complete", async () => {
    const pipeline = new ImagePipeline({
      transform: async (image) => {
        if (image.data[0] === 13) throw new Error("boom");
        return invert(image);
      },
    });
    const bad = pipeline.submit(img(13, 0, 0, 255));
    const good = pipeline.submit(img(0, 0, 0, 255));
    await expect(bad).rejects.toThrow("boom");
    await expect(good).resolves.toMatchObject({ image: img(255, 255, 255, 255) });
  });

  it("rejects new work when the waiting queue is full", async () => {
    const gate = deferred();
    const pipeline = new ImagePipeline({
      concurrency: 1,
      maxQueue: 1,
      transform: async (image) => {
        await gate.promise;
        return image;
      },
    });
    const first = pipeline.submit(img(1, 1, 1, 255));
    const second = pipeline.submit(img(2, 2, 2, 255));
    await expect(pipeline.submit(img(3, 3, 3, 255))).rejects.toThrow(/queue full/);
    gate.resolve();
    await expect(first).resolves.toBeDefined();
    await expect(second).resolves.toBeDefined();
  });

  it("close() drains accepted work and rejects later submits", async () => {
    const gate = deferred();
    const pipeline = new ImagePipeline({
      transform: async (image) => {
        await gate.promise;
        return image;
      },
    });
    const job = pipeline.submit(img(1, 2, 3, 255));
    const closing = pipeline.close();
    await expect(pipeline.submit(img(4, 5, 6, 255))).rejects.toThrow(/closed/);
    gate.resolve();
    await closing;
    await expect(job).resolves.toBeDefined();
    expect(pipeline.getPendingCount()).toBe(0);
  });
});

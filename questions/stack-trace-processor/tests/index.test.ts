import { describe, expect, it } from "vitest";
import { StackTraceProcessor } from "../src/index.js";

const fmt = (events: ReturnType<StackTraceProcessor["push"]>) =>
  events.map((e) => `${e.type}:${e.frame}@${e.depth}`);

describe("confirmation", () => {
  it("emits starts only after the required consecutive samples", () => {
    const p = new StackTraceProcessor();
    expect(p.push(["main", "a"])).toEqual([]);
    expect(fmt(p.push(["main", "a"]))).toEqual(["start:main@0", "start:a@1"]);
  });

  it("filters transient frames that never confirm", () => {
    const p = new StackTraceProcessor();
    p.push(["main", "a"]);
    p.push(["main", "a"]);
    expect(p.push(["main", "a", "transient"])).toEqual([]);
    expect(p.push(["main", "a"])).toEqual([]);
    expect(p.push(["main", "a"])).toEqual([]);
    expect(fmt(p.flush())).toEqual(["end:a@1", "end:main@0"]);
  });

  it("supports confirmations: 1 and 3", () => {
    const one = new StackTraceProcessor({ confirmations: 1 });
    expect(fmt(one.push(["x"]))).toEqual(["start:x@0"]);

    const three = new StackTraceProcessor({ confirmations: 3 });
    expect(three.push(["x"])).toEqual([]);
    expect(three.push(["x"])).toEqual([]);
    expect(fmt(three.push(["x"]))).toEqual(["start:x@0"]);
  });

  it("validates options and frames", () => {
    expect(() => new StackTraceProcessor({ confirmations: 0 })).toThrow(RangeError);
    const p = new StackTraceProcessor();
    expect(() => p.push("main" as never)).toThrow(TypeError);
    expect(() => p.push([""])).toThrow(TypeError);
    expect(() => p.push([42 as never])).toThrow(TypeError);
  });
});

describe("transitions", () => {
  it("ends the diverging suffix deepest-first, then starts the new suffix", () => {
    const p = new StackTraceProcessor();
    p.push(["main", "a", "b"]);
    p.push(["main", "a", "b"]);
    p.push(["main", "c"]);
    const events = p.push(["main", "c"]);
    expect(fmt(events)).toEqual(["end:b@2", "end:a@1", "start:c@1"]);
  });

  it("keeps the common prefix open across deepening and shallowing", () => {
    const p = new StackTraceProcessor();
    p.push(["main", "a"]);
    p.push(["main", "a"]);
    p.push(["main", "a", "deep"]);
    expect(fmt(p.push(["main", "a", "deep"]))).toEqual(["start:deep@2"]);
    p.push(["main"]);
    expect(fmt(p.push(["main"]))).toEqual(["end:deep@2", "end:a@1"]);
  });

  it("handles recursion as separate depths", () => {
    const p = new StackTraceProcessor();
    p.push(["f", "f", "f"]);
    expect(fmt(p.push(["f", "f", "f"]))).toEqual(["start:f@0", "start:f@1", "start:f@2"]);
    expect(fmt(p.flush())).toEqual(["end:f@2", "end:f@1", "end:f@0"]);
  });

  it("closes everything when the confirmed stack becomes empty", () => {
    const p = new StackTraceProcessor();
    p.push(["main", "a"]);
    p.push(["main", "a"]);
    p.push([]);
    expect(fmt(p.push([]))).toEqual(["end:a@1", "end:main@0"]);
    expect(p.flush()).toEqual([]);
  });

  it("labels events with the confirming sample index", () => {
    const p = new StackTraceProcessor();
    p.push(["a"]); // sample 0
    const events = p.push(["a"]); // sample 1 confirms
    expect(events[0]).toMatchObject({ sampleIndex: 1 });
    p.push(["b"]); // sample 2
    const next = p.push(["b"]); // sample 3
    expect(next[0]).toMatchObject({ sampleIndex: 3 });
  });
});

describe("flush and snapshots", () => {
  it("flush confirms a pending stack once, then closes all frames", () => {
    const p = new StackTraceProcessor();
    p.push(["main", "a"]);
    // Only one sample seen: flush still emits starts then ends.
    expect(fmt(p.flush())).toEqual(["start:main@0", "start:a@1", "end:a@1", "end:main@0"]);
    expect(p.flush()).toEqual([]);
  });

  it("flush on an idle processor is a no-op", () => {
    expect(new StackTraceProcessor().flush()).toEqual([]);
  });

  it("snapshot/restore resumes equivalently mid-confirmation", () => {
    const original = new StackTraceProcessor();
    original.push(["main", "a"]);
    const restored = StackTraceProcessor.restore(original.snapshot());
    expect(fmt(restored.push(["main", "a"]))).toEqual(["start:main@0", "start:a@1"]);

    // The original continues independently.
    expect(fmt(original.push(["main", "a"]))).toEqual(["start:main@0", "start:a@1"]);
  });

  it("snapshot/restore preserves confirmed stacks and indices", () => {
    const p = new StackTraceProcessor();
    p.push(["main", "a"]);
    p.push(["main", "a"]);
    const restored = StackTraceProcessor.restore(p.snapshot());
    restored.push(["main", "b"]);
    const events = restored.push(["main", "b"]);
    expect(fmt(events)).toEqual(["end:a@1", "start:b@1"]);
    expect(events[0]).toMatchObject({ sampleIndex: 3 });
  });

  it("snapshots are detached copies", () => {
    const p = new StackTraceProcessor();
    p.push(["main", "a"]);
    const snap = p.snapshot();
    snap.pending!.push("evil");
    snap.confirmed.push("evil");
    expect(fmt(p.push(["main", "a"]))).toEqual(["start:main@0", "start:a@1"]);
  });

  it("restore validates snapshots", () => {
    expect(() => StackTraceProcessor.restore(null as never)).toThrow(TypeError);
    expect(() =>
      StackTraceProcessor.restore({ confirmed: [], pending: null, pendingCount: -1, sampleIndex: 0 }),
    ).toThrow(RangeError);
  });
});

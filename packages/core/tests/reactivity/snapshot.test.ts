import { beforeEach, describe, expect, it } from "bun:test";

import { _resetSnapshotPool, forEachSnapshot } from "../../src/reactivity/snapshot";

describe("forEachSnapshot", () => {
  beforeEach(() => {
    _resetSnapshotPool();
  });

  it("visits every member in insertion order", () => {
    const seen: number[] = [];
    forEachSnapshot(new Set([1, 2, 3]), (n) => seen.push(n));
    expect(seen).toEqual([1, 2, 3]);
  });

  it("does nothing for an empty set", () => {
    let calls = 0;
    forEachSnapshot(new Set<number>(), () => calls++);
    expect(calls).toBe(0);
  });

  it("does not visit members added during iteration", () => {
    // The guarantee compute() depends on: evaluate() re-registers a scoped
    // effect on the node being notified, and visiting it would loop forever.
    const set = new Set([1]);
    const seen: number[] = [];
    forEachSnapshot(set, (n) => {
      seen.push(n);
      if (n === 1) set.add(99);
    });
    expect(seen).toEqual([1]);
    expect(set.has(99)).toBe(true);
  });

  it("still visits members deleted during iteration", () => {
    // Matches Array.from() semantics: the snapshot is taken up front.
    const set = new Set([1, 2, 3]);
    const seen: number[] = [];
    forEachSnapshot(set, (n) => {
      seen.push(n);
      set.delete(3);
    });
    expect(seen).toEqual([1, 2, 3]);
  });

  it("does not leak the previous snapshot into the next call", () => {
    const first: number[] = [];
    const second: number[] = [];
    forEachSnapshot(new Set([1, 2, 3]), (n) => first.push(n));
    forEachSnapshot(new Set([7]), (n) => second.push(n));
    expect(first).toEqual([1, 2, 3]);
    expect(second).toEqual([7]);
  });

  it("keeps nested cascades on separate buffers", () => {
    // A reactive cascade re-enters constantly: notifying one signal runs
    // effects that notify others. Each nesting level needs its own snapshot.
    const outer: number[] = [];
    const inner: number[] = [];
    const innermost: number[] = [];
    forEachSnapshot(new Set([1, 2]), (n) => {
      outer.push(n);
      forEachSnapshot(new Set([10, 20]), (m) => {
        inner.push(m);
        forEachSnapshot(new Set([100]), (k) => innermost.push(k));
      });
    });
    expect(outer).toEqual([1, 2]);
    expect(inner).toEqual([10, 20, 10, 20]);
    expect(innermost).toEqual([100, 100, 100, 100]);
  });

  it("recovers when a callback throws", () => {
    expect(() =>
      forEachSnapshot(new Set([1, 2]), (n) => {
        if (n === 1) throw new Error("boom");
      }),
    ).toThrow("boom");

    // The buffer and the depth counter must both be clean for the next call.
    const seen: number[] = [];
    forEachSnapshot(new Set([5, 6]), (n) => seen.push(n));
    expect(seen).toEqual([5, 6]);
  });

  it("recovers when a nested callback throws", () => {
    expect(() =>
      forEachSnapshot(new Set([1]), () => {
        forEachSnapshot(new Set([2]), () => {
          throw new Error("nested boom");
        });
      }),
    ).toThrow("nested boom");

    const seen: number[] = [];
    forEachSnapshot(new Set([9]), (n) => seen.push(n));
    expect(seen).toEqual([9]);
  });
});

import { describe, expect, it } from "bun:test";

import { createSnapshotIterator } from "../../src/reactivity/snapshot";

describe("createSnapshotIterator", () => {
  it("visits every member in insertion order", () => {
    const each = createSnapshotIterator<number>();
    const seen: number[] = [];
    each(new Set([1, 2, 3]), (n) => seen.push(n));
    expect(seen).toEqual([1, 2, 3]);
  });

  it("does nothing for an empty set", () => {
    const each = createSnapshotIterator<number>();
    let calls = 0;
    each(new Set<number>(), () => calls++);
    expect(calls).toBe(0);
  });

  it("does not visit members added during iteration", () => {
    // This is the guarantee compute() depends on: evaluate() re-registers a
    // scoped effect on the node being notified, and visiting it would loop.
    const each = createSnapshotIterator<number>();
    const set = new Set([1]);
    const seen: number[] = [];
    each(set, (n) => {
      seen.push(n);
      if (n === 1) set.add(99);
    });
    expect(seen).toEqual([1]);
    expect(set.has(99)).toBe(true);
  });

  it("still visits members deleted during iteration", () => {
    // Matches Array.from() semantics: the snapshot is taken up front.
    const each = createSnapshotIterator<number>();
    const set = new Set([1, 2, 3]);
    const seen: number[] = [];
    each(set, (n) => {
      seen.push(n);
      set.delete(3);
    });
    expect(seen).toEqual([1, 2, 3]);
  });

  it("is reusable across calls without leaking the previous snapshot", () => {
    const each = createSnapshotIterator<number>();
    const first: number[] = [];
    const second: number[] = [];
    each(new Set([1, 2, 3]), (n) => first.push(n));
    each(new Set([7]), (n) => second.push(n));
    expect(first).toEqual([1, 2, 3]);
    expect(second).toEqual([7]);
  });

  it("handles a callback that re-enters the same iterator", () => {
    const each = createSnapshotIterator<number>();
    const outer: number[] = [];
    const inner: number[] = [];
    each(new Set([1, 2]), (n) => {
      outer.push(n);
      if (n === 1) each(new Set([10, 20]), (m) => inner.push(m));
    });
    expect(outer).toEqual([1, 2]);
    expect(inner).toEqual([10, 20]);
  });

  it("recovers when a callback throws", () => {
    const each = createSnapshotIterator<number>();
    expect(() =>
      each(new Set([1, 2]), (n) => {
        if (n === 1) throw new Error("boom");
      }),
    ).toThrow("boom");

    // The buffer must be clear, so the next call is unaffected.
    const seen: number[] = [];
    each(new Set([5, 6]), (n) => seen.push(n));
    expect(seen).toEqual([5, 6]);
  });
});

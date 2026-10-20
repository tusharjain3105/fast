import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { batch } from "../../src/reactivity/batch";
import { compute } from "../../src/reactivity/compute";
import { withTracking } from "../../src/reactivity/context";
import { _setSSR } from "../../src/reactivity/env";
import { state } from "../../src/reactivity/state";
import { store } from "../../src/reactivity/store";

// ---------------------------------------------------------------------------
// PRD-137 Task 1: batch() settles every signal before notifying
// ---------------------------------------------------------------------------

describe("batch(): settles every signal before notifying", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("a compute subscriber on the first state reads a compute over the second at its new value", () => {
    const first = state(0);
    const second = state("a");
    const overSecond = compute(() => second.value.toUpperCase());
    expect(overSecond.value).toBe("A");
    const seen: string[] = [];
    compute(() => first.value).subscribe(() => seen.push(overSecond.value));
    batch(() => {
      first.value = 1;
      second.value = "b";
    });
    expect(seen).toEqual(["B"]);
  });

  it("a subscriber on the first state reads a compute over the second at its new value", () => {
    const first = state(0);
    const second = state("a");
    const overSecond = compute(() => second.value.toUpperCase());
    expect(overSecond.value).toBe("A");
    const seen: string[] = [];
    first.subscribe(() => seen.push(overSecond.value));
    batch(() => {
      first.value = 1;
      second.value = "b";
    });
    expect(seen).toEqual(["B"]);
  });

  it("a subscriber on a compute that reads both sees one settled value", () => {
    const first = state(0);
    const second = state(0);
    const doubled = compute(() => second.value * 2);
    expect(doubled.value).toBe(0);
    const seen: string[] = [];
    compute(() => first.value).subscribe((value) => seen.push(`${value}:${doubled.value}`));
    batch(() => {
      first.value = 1;
      second.value = 5;
    });
    expect(seen).toEqual(["1:10"]);
  });

  it("store() paths: a subscriber on the first path reads a compute over the second", () => {
    const s = store({ first: 0, second: "a" });
    const overSecond = compute(() => s.second.toUpperCase());
    expect(overSecond.value).toBe("A");
    const seen: string[] = [];
    compute(() => s.first).subscribe(() => seen.push(overSecond.value));
    batch(() => {
      s.first = 1;
      s.second = "b";
    });
    expect(seen).toEqual(["B"]);
  });

  it("store() and state() mixed: either order settles before any subscriber runs", () => {
    const s = store({ path: "/list" });
    const key = state<string | null>("k1");
    const pathname = compute(() => s.path);
    expect(pathname.value).toBe("/list");
    const seen: string[] = [];
    compute(() => `${s.path}|${key.value}`).subscribe(() => seen.push(pathname.value));
    batch(() => {
      key.value = null;
      s.path = "/next";
    });
    expect(seen).toEqual(["/next"]);
  });

  it("a write inside a subscriber during the flush still notifies its readers", () => {
    const first = state(0);
    const second = state(0);
    const third = state(0);
    const seen: number[] = [];
    first.subscribe((value) => {
      third.value = value * 100;
    });
    compute(() => third.value + second.value).subscribe((value) => seen.push(value));
    batch(() => {
      first.value = 1;
      second.value = 2;
    });
    expect(third.value).toBe(100);
    expect(seen.at(-1)).toBe(102);
  });

  it("a state written again inside a subscriber during the flush notifies its subscribers once per value", () => {
    const first = state(0);
    const second = state(0);
    const seen: number[] = [];
    first.subscribe(() => {
      second.value = 10;
    });
    second.subscribe((value) => seen.push(value));
    batch(() => {
      first.value = 1;
      second.value = 5;
    });
    expect(second.value).toBe(10);
    expect(seen).toEqual([10]);
  });

  it("each subscriber runs once per batch", () => {
    const first = state(0);
    const second = state(0);
    const onFirst: number[] = [];
    const onSum: number[] = [];
    first.subscribe((value) => onFirst.push(value));
    compute(() => first.value + second.value).subscribe((value) => onSum.push(value));
    batch(() => {
      first.value = 1;
      first.value = 2;
      second.value = 3;
    });
    expect(onFirst).toEqual([2]);
    expect(onSum).toEqual([5]);
  });

  it("outside a batch: a state subscriber still runs before the write returns", () => {
    const s = state(0);
    const seen: number[] = [];
    s.subscribe((value) => seen.push(value));
    s.value = 1;
    expect(seen).toEqual([1]);
  });

  it("a subscriber that throws during the flush leaves the next write notifying normally", () => {
    const first = state(0);
    const second = state(0);
    const doubled = compute(() => second.value * 2);
    expect(doubled.value).toBe(0);
    const onSecond: number[] = [];
    const onDoubled: number[] = [];
    let shouldThrow = true;
    first.subscribe(() => {
      if (shouldThrow) throw new Error("boom");
    });
    second.subscribe((value) => onSecond.push(value));
    doubled.subscribe((value) => onDoubled.push(value));
    expect(() =>
      batch(() => {
        first.value = 1;
        second.value = 1;
      }),
    ).toThrow("boom");
    shouldThrow = false;
    second.value = 2;
    expect(onSecond.at(-1)).toBe(2);
    expect(onDoubled.at(-1)).toBe(4);
    // A batch after the throw still defers and flushes once.
    batch(() => {
      first.value = 2;
      second.value = 3;
      expect(onSecond.at(-1)).toBe(2);
    });
    expect(onSecond.at(-1)).toBe(3);
    expect(onDoubled.at(-1)).toBe(6);
  });

  it("a state written inside an effect delivers to its subscribers at the end of the cascade", () => {
    const source = state(0);
    const written = state(0);
    const order: string[] = [];
    written.subscribe((value) => order.push(`subscriber ${value}`));
    const effect = (): void => {
      written.value = source.peek() * 10;
      order.push("effect done");
    };
    withTracking(effect, () => source.value);
    source.value = 1;
    expect(order).toEqual(["effect done", "subscriber 10"]);
  });
});

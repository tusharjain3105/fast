import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { Show } from "../../src/dom/control-flow";
import { h } from "../../src/dom/h";
import { batch } from "../../src/reactivity/batch";
import { compute } from "../../src/reactivity/compute";
import { _setSSR } from "../../src/reactivity/env";
import { state } from "../../src/reactivity/state";

// PRD-86: a compute read by another subscriber during a flush, before its own
// pending notification runs, must still deliver the new value to its subscribers.

// ---------------------------------------------------------------------------
// Task 1: Show plus sibling
// ---------------------------------------------------------------------------
describe("compute() — shared between a Show branch and a sibling", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("updates the sibling when Show mounts a branch that reads the same compute", () => {
    const s = state(1);
    const open = compute(() => s.value > 1);
    const label = compute(() => "n=" + s.value);
    const app = h(
      "div",
      null,
      Show({ when: open, children: () => h("i", null, label) }),
      h("b", null, label),
    ) as HTMLElement;
    document.body.appendChild(app);

    s.value = 2;
    expect(app.querySelector("b")?.textContent).toBe("n=2");
    expect(app.querySelector("i")?.textContent).toBe("n=2");

    s.value = 3;
    expect(app.querySelector("b")?.textContent).toBe("n=3");
    expect(app.querySelector("i")?.textContent).toBe("n=3");
    app.remove();
  });
});

// ---------------------------------------------------------------------------
// Task 1: Early readers during a flush
// ---------------------------------------------------------------------------
describe("compute() — early reader during a flush", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it(".value as the early reader — subscriber still receives the new value", () => {
    const s = state(1);
    const trigger = compute(() => s.value);
    const label = compute(() => "n=" + s.value);
    const early: string[] = [];
    const seen: string[] = [];
    trigger.subscribe(() => early.push(label.value));
    label.subscribe((v) => seen.push(v));

    s.value = 2;
    expect(early).toEqual(["n=2"]);
    expect(seen).toEqual(["n=2"]);
  });

  it("peek() as the early reader — subscriber still receives the new value", () => {
    const s = state(1);
    const trigger = compute(() => s.value);
    const label = compute(() => "n=" + s.value);
    const seen: string[] = [];
    trigger.subscribe(() => label.peek());
    label.subscribe((v) => seen.push(v));

    s.value = 2;
    expect(seen).toEqual(["n=2"]);
  });

  it("subscribe() as the early reader — old subscriber updates, new one is not re-notified", () => {
    const s = state(1);
    const trigger = compute(() => s.value);
    const label = compute(() => "n=" + s.value);
    const seen: string[] = [];
    const late: string[] = [];
    trigger.subscribe(() => {
      label.subscribe((v) => late.push(v));
    });
    label.subscribe((v) => seen.push(v));

    s.value = 2;
    expect(seen).toEqual(["n=2"]);
    // Subscribed already at n=2, so this flush has nothing new for it.
    expect(late).toEqual([]);
  });

  it("chain of three computes — every subscriber in the chain receives the new value", () => {
    const s = state(1);
    const trigger = compute(() => s.value);
    const a = compute(() => s.value + 1);
    const b = compute(() => a.value * 2);
    const c = compute(() => "c=" + b.value);
    const seenA: number[] = [];
    const seenB: number[] = [];
    const seenC: string[] = [];
    trigger.subscribe(() => c.value);
    a.subscribe((v) => seenA.push(v));
    b.subscribe((v) => seenB.push(v));
    c.subscribe((v) => seenC.push(v));

    s.value = 2;
    expect(seenA).toEqual([3]);
    expect(seenB).toEqual([6]);
    expect(seenC).toEqual(["c=6"]);
  });

  it("inside batch() — subscriber receives only the final value, once", () => {
    const s = state(1);
    const trigger = compute(() => s.value);
    const label = compute(() => "n=" + s.value);
    const seen: string[] = [];
    trigger.subscribe(() => label.value);
    label.subscribe((v) => seen.push(v));

    batch(() => {
      s.value = 2;
      s.value = 3;
    });
    expect(seen).toEqual(["n=3"]);
  });
});

// ---------------------------------------------------------------------------
// Task 1: Notification count per subscriber
// ---------------------------------------------------------------------------
describe("compute() — notification count per subscriber", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("notifies each subscriber at most once per flush", () => {
    const s = state(1);
    const trigger = compute(() => s.value);
    const label = compute(() => "n=" + s.value);
    let first = 0;
    let second = 0;
    trigger.subscribe(() => label.value);
    label.subscribe(() => first++);
    label.subscribe(() => second++);

    s.value = 2;
    expect([first, second]).toEqual([1, 1]);
    s.value = 3;
    expect([first, second]).toEqual([2, 2]);
  });

  it("same callback subscribed twice — called once per change, one unsubscribe removes it", () => {
    const s = state(1);
    const label = compute(() => "n=" + s.value);
    const seen: string[] = [];
    const cb = (v: string): void => {
      seen.push(v);
    };
    const unsubscribeFirst = label.subscribe(cb);
    label.subscribe(cb);

    s.value = 2;
    expect(seen).toEqual(["n=2"]);

    unsubscribeFirst();
    s.value = 3;
    expect(seen).toEqual(["n=2"]);
  });

  it("does not notify when the value is unchanged by Object.is — even after an early read", () => {
    const s = state(2);
    const trigger = compute(() => s.value);
    const parity = compute(() => s.value % 2);
    let calls = 0;
    trigger.subscribe(() => parity.value);
    parity.subscribe(() => calls++);

    s.value = 4;
    expect(calls).toBe(0);
  });

  it("NaN result is unchanged by Object.is — no notification", () => {
    const s = state(1);
    const trigger = compute(() => s.value);
    const nan = compute(() => (s.value > 0 ? Number.NaN : 0));
    let calls = 0;
    trigger.subscribe(() => nan.value);
    nan.subscribe(() => calls++);

    s.value = 5;
    expect(calls).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Task 1: Re-entrant write inside a subscriber
// ---------------------------------------------------------------------------
describe("compute() — re-entrant write inside a subscriber", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("later subscribers end on the newest value, not the one the flush started with", () => {
    const s = state(1);
    const label = compute(() => s.value);
    const writer: number[] = [];
    const seen: number[] = [];
    label.subscribe((v) => {
      writer.push(v);
      if (v === 2) s.value = 3;
    });
    label.subscribe((v) => seen.push(v));

    s.value = 2;
    expect(label.value).toBe(3);
    expect(writer).toEqual([2, 3]);
    // Exactly once: the nested flush already gave it 3, so the outer one must not repeat it.
    expect(seen).toEqual([3]);
  });

  it("write inside batch() in a subscriber — later subscribers get the newest value once", () => {
    const s = state(1);
    const other = state(0);
    const label = compute(() => s.value + other.value);
    const seen: number[] = [];
    label.subscribe((v) => {
      if (v !== 2) return;
      batch(() => {
        s.value = 3;
        other.value = 1;
      });
    });
    label.subscribe((v) => seen.push(v));

    s.value = 2;
    expect(label.value).toBe(4);
    expect(seen).toEqual([4]);
  });
});

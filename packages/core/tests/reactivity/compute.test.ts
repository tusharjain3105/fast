import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { batch } from "../../src/reactivity/batch";
import { compute } from "../../src/reactivity/compute";
import { _setSSR } from "../../src/reactivity/env";
import { state } from "../../src/reactivity/state";
import { store } from "../../src/reactivity/store";

beforeEach(() => _setSSR(false));
afterEach(() => _setSSR(true));

// ---------------------------------------------------------------------------
// Task 1: Lazy evaluation
// ---------------------------------------------------------------------------
describe("compute() — lazy evaluation", () => {
  it("getter is NOT called on creation", () => {
    let calls = 0;
    compute(() => {
      calls++;
      return 42;
    });
    expect(calls).toBe(0);
  });

  it("getter is called exactly once on first .value read", () => {
    let calls = 0;
    const c = compute(() => {
      calls++;
      return 42;
    });
    c.value;
    expect(calls).toBe(1);
  });

  it("getter is NOT called again on subsequent reads when dep is unchanged", () => {
    let calls = 0;
    const c = compute(() => {
      calls++;
      return 42;
    });
    c.value;
    c.value;
    c.value;
    expect(calls).toBe(1);
  });

  it("getter is re-called after a dependency changes", () => {
    let calls = 0;
    const s = state(1);
    const c = compute(() => {
      calls++;
      return s.value * 2;
    });

    c.value; // first read — calls getter (calls=1)
    s.value = 2; // invalidates cache
    c.value; // stale — calls getter again (calls=2)

    expect(calls).toBe(2);
    expect(c.value).toBe(4);
  });

  it("getter is NOT called again until the next dependency change", () => {
    let calls = 0;
    const s = state(1);
    const c = compute(() => {
      calls++;
      return s.value;
    });

    c.value; // calls=1
    c.value; // cached — calls=1
    s.value = 2;
    c.value; // stale — calls=2
    c.value; // cached — calls=2

    expect(calls).toBe(2);
  });

  it("TypeScript: infers return type without explicit annotation", () => {
    const s = state("hello");
    const c = compute(() => s.value.toUpperCase());
    // Compile-time check: c.value should be string
    const result: string = c.value;
    expect(result).toBe("HELLO");
  });
});

// ---------------------------------------------------------------------------
// Task 2: Memoization — re-evaluates only when a tracked dep changes
// ---------------------------------------------------------------------------
describe("compute() — memoization", () => {
  it("multiple dep writes between two reads cause only one re-evaluation", () => {
    let calls = 0;
    const s = state(0);
    const c = compute(() => {
      calls++;
      return s.value;
    });

    c.value; // calls=1
    s.value = 1;
    s.value = 2;
    s.value = 3;
    // Three writes — cache is stale but getter should only run once on next read
    c.value; // calls=2

    expect(calls).toBe(2);
    expect(c.value).toBe(3);
  });

  it("writing to a non-dependency signal does NOT invalidate the cache", () => {
    let calls = 0;
    const a = state(1);
    const b = state(100); // never read inside getter
    const c = compute(() => {
      calls++;
      return a.value;
    });

    c.value; // calls=1
    b.value = 999; // should not invalidate
    c.value; // should still be cached — calls=1

    expect(calls).toBe(1);
    expect(c.value).toBe(1);
  });

  it("batch: multiple dep writes in one batch cause one re-evaluation", () => {
    let calls = 0;
    const s = state(0);
    const c = compute(() => {
      calls++;
      return s.value;
    });

    c.value; // calls=1
    batch(() => {
      s.value = 10;
      s.value = 20;
      s.value = 30;
    });
    c.value; // calls=2

    expect(calls).toBe(2);
    expect(c.value).toBe(30);
  });

  it("dynamic deps: after re-evaluation, old dep no longer triggers re-evaluation", () => {
    const toggle = state(true);
    const a = state(1);
    const b = state(100);
    let calls = 0;

    const c = compute(() => {
      calls++;
      return toggle.value ? a.value : b.value;
    });

    c.value; // calls=1, deps: toggle, a
    toggle.value = false;
    c.value; // calls=2, deps: toggle, b — no longer reads a

    const callsAfterSwitch = calls; // should be 2
    a.value = 999; // old dep — must NOT invalidate
    // reading c.value should NOT call getter again
    c.value;

    expect(calls).toBe(callsAfterSwitch);
    expect(c.value).toBe(100);
  });
});

// ---------------------------------------------------------------------------
// Task 3: Dependency auto-tracking
// ---------------------------------------------------------------------------
describe("compute() — dependency auto-tracking", () => {
  it("state() read inside getter registers compute as subscriber", () => {
    const s = state(1);
    const c = compute(() => s.value * 2);

    expect(c.value).toBe(2);
    s.value = 5;
    expect(c.value).toBe(10);
  });

  it("store() property read inside getter registers compute as subscriber", () => {
    const user = store({ first: "John", last: "Doe" });
    const c = compute(() => `${user.first} ${user.last}`);

    expect(c.value).toBe("John Doe");
    user.first = "Jane";
    expect(c.value).toBe("Jane Doe");
  });

  it("state() read outside getter does NOT register compute as a dependency", () => {
    const a = state(1);
    const b = state(10);
    let calls = 0;

    // a.value is read before compute() is created — no tracking context yet
    const snapshot = a.value;
    const c = compute(() => {
      calls++;
      return b.value;
    });

    c.value; // calls=1, only b is a dep
    a.value = 999; // should NOT invalidate c
    c.value; // calls=1 still

    expect(calls).toBe(1);
    expect(snapshot).toBe(1);
  });

  it("multiple state deps — mutating any one invalidates the cache", () => {
    const a = state(1);
    const b = state(10);
    const c = compute(() => a.value + b.value);

    expect(c.value).toBe(11);
    a.value = 2;
    expect(c.value).toBe(12);
    b.value = 20;
    expect(c.value).toBe(22);
  });
});

// ---------------------------------------------------------------------------
// Task 4: subscribe() — external watchers
// ---------------------------------------------------------------------------
describe("compute() — subscribe()", () => {
  it("subscriber fires when dep changes and computed value differs", () => {
    const s = state(1);
    const c = compute(() => s.value * 2);
    const received: number[] = [];

    c.subscribe((v) => received.push(v));
    s.value = 5;

    expect(received).toEqual([10]);
  });

  it("subscriber does NOT fire if new computed value equals the previous value", () => {
    const s = state(2);
    // c.value = s.value % 2 — always 0 regardless of even s
    const c = compute(() => s.value % 2);
    const received: number[] = [];

    c.value; // prime the cache (value = 0)
    c.subscribe((v) => received.push(v));

    s.value = 4; // new value, but c.value = 0 again — no notification
    expect(received).toHaveLength(0);
  });

  it("subscriber fires immediately on first dep change after subscribe", () => {
    const s = state("a");
    const c = compute(() => s.value.toUpperCase());
    let fires = 0;

    c.subscribe(() => fires++);
    s.value = "b";
    s.value = "c";

    expect(fires).toBe(2);
  });

  it("unsubscribe stops further notifications", () => {
    const s = state(1);
    const c = compute(() => s.value);
    const received: number[] = [];

    const unsub = c.subscribe((v) => received.push(v));
    s.value = 2;
    unsub();
    s.value = 3;

    expect(received).toEqual([2]);
  });

  it("SSR: subscribe() is a no-op and returns safe cleanup", () => {
    _setSSR(true);
    const s = state(1);
    const c = compute(() => s.value);
    let fires = 0;

    const unsub = c.subscribe(() => fires++);
    s.value = 2;

    expect(fires).toBe(0);
    expect(() => unsub()).not.toThrow();
    _setSSR(false);
  });

  it("batch: subscriber fires exactly once when multiple deps change in a batch", () => {
    const a = state(1);
    const b = state(10);
    const c = compute(() => a.value + b.value);
    const received: number[] = [];

    c.subscribe((v) => received.push(v));
    batch(() => {
      a.value = 2;
      b.value = 20;
    });

    expect(received).toHaveLength(1);
    expect(received[0]).toBe(22);
  });
});

// ---------------------------------------------------------------------------
// Task 5: Nested compute()
// ---------------------------------------------------------------------------
describe("compute() — nested compute()", () => {
  it("inner compute tracks its own deps independently", () => {
    const a = state(1);
    const b = state(10);
    let innerCalls = 0;
    let outerCalls = 0;

    const inner = compute(() => {
      innerCalls++;
      return a.value * 2;
    });
    const outer = compute(() => {
      outerCalls++;
      return inner.value + b.value;
    });

    outer.value; // both evaluate: innerCalls=1, outerCalls=1

    // Mutating a invalidates inner, which propagates to outer
    a.value = 2;
    outer.value; // outer re-evaluates: innerCalls=2, outerCalls=2

    expect(innerCalls).toBe(2);
    expect(outerCalls).toBe(2);
    expect(outer.value).toBe(14); // (2*2) + 10
  });

  it("mutating outer-only dep does not re-evaluate inner", () => {
    const a = state(1);
    const b = state(10);
    let innerCalls = 0;

    const inner = compute(() => {
      innerCalls++;
      return a.value;
    });
    const outer = compute(() => inner.value + b.value);

    outer.value; // innerCalls=1

    b.value = 20; // outer-only dep — inner should NOT re-evaluate
    outer.value;

    expect(innerCalls).toBe(1);
    expect(outer.value).toBe(21);
  });

  it("two sibling compute() instances have fully isolated dependency sets", () => {
    const a = state(1);
    const b = state(10);
    let aCalls = 0;
    let bCalls = 0;

    const ca = compute(() => {
      aCalls++;
      return a.value * 2;
    });
    const cb = compute(() => {
      bCalls++;
      return b.value * 2;
    });

    ca.value; // aCalls=1
    cb.value; // bCalls=1

    a.value = 5; // only ca should re-evaluate
    ca.value; // aCalls=2
    // cb should NOT have been invalidated
    cb.value; // bCalls=1 still

    expect(aCalls).toBe(2);
    expect(bCalls).toBe(1);
  });

  it("inner and outer compute() via withTracking — outer re-runs when inner changes", () => {
    const s = state(1);
    const inner = compute(() => s.value * 2);
    let outerRuns = 0;

    // Simulate what JSX compiler does: outer compute wrapping a template expression
    const outer = compute(() => {
      outerRuns++;
      return inner.value + 100;
    });

    outer.value; // outerRuns=1
    s.value = 5; // invalidates inner → propagates to outer
    outer.value; // outerRuns=2

    expect(outerRuns).toBe(2);
    expect(outer.value).toBe(110); // (5*2) + 100
  });
});

// ---------------------------------------------------------------------------
// Task 6: peek() — untracked read
// ---------------------------------------------------------------------------
describe("compute() — peek()", () => {
  it("returns the current computed value", () => {
    const s = state(5);
    const c = compute(() => s.value * 2);
    expect(c.peek()).toBe(10);
  });

  it("evaluates a stale compute without tracking", () => {
    const s = state(1);
    const c = compute(() => s.value * 3);
    c.value; // prime
    s.value = 4; // invalidate
    expect(c.peek()).toBe(12);
  });

  it("does not register a tracking dependency on an outer compute", () => {
    const s = state(1);
    const inner = compute(() => s.value * 2);
    let outerCalls = 0;

    const outer = compute(() => {
      outerCalls++;
      // peek() should NOT make outer depend on inner
      return inner.peek() + 100;
    });

    outer.value; // outerCalls=1
    s.value = 5; // inner invalidated, but outer should NOT be notified
    outer.value; // should still be cached — outerCalls=1

    expect(outerCalls).toBe(1);
  });

  it("works in SSR mode", () => {
    _setSSR(true);
    const s = state(3);
    const c = compute(() => s.value + 1);
    expect(c.peek()).toBe(4);
    _setSSR(false);
  });
});

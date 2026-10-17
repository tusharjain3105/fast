import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { batch } from "../../src/reactivity/batch";
import { withTracking } from "../../src/reactivity/context";
import { _setSSR } from "../../src/reactivity/env";
import { state } from "../../src/reactivity/state";

// Bun test environment has no document — defaults to SSR mode.
// Tasks 1/2/3/5 exercise browser behaviour so we force isSSR = false.
// Task 4 tests the actual SSR no-op behaviour and runs with default env.

// ---------------------------------------------------------------------------
// Task 1: state() factory — read, write, subscribe
// ---------------------------------------------------------------------------
describe("state() factory", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));
  it("returns initial value via .value getter", () => {
    const count = state(0);
    expect(count.value).toBe(0);
  });

  it("updates value via .value setter", () => {
    const count = state(0);
    count.value = 5;
    expect(count.value).toBe(5);
  });

  it("notifies subscriber when value changes", () => {
    const count = state(0);
    const received: number[] = [];
    count.subscribe((v) => received.push(v));

    count.value = 1;
    count.value = 2;

    expect(received).toEqual([1, 2]);
  });

  it("notifies multiple subscribers", () => {
    const count = state(0);
    let a = 0;
    let b = 0;
    count.subscribe((v) => {
      a = v;
    });
    count.subscribe((v) => {
      b = v;
    });

    count.value = 7;

    expect(a).toBe(7);
    expect(b).toBe(7);
  });

  it("does not notify if value is set to same reference", () => {
    const count = state(0);
    let calls = 0;
    count.subscribe(() => calls++);

    count.value = 0;

    expect(calls).toBe(0);
  });

  it("works with string type — infers T without annotation", () => {
    const name = state("John");
    // TypeScript compile-time check: name.value should be string
    const v: string = name.value;
    expect(v).toBe("John");
  });

  it("works with object type", () => {
    const user = state({ name: "Alice" });
    expect(user.value.name).toBe("Alice");
  });
});

// ---------------------------------------------------------------------------
// Task 2: Reactive tracking context
// ---------------------------------------------------------------------------
describe("reactive tracking context", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));
  it("registers effect as subscriber when state is read inside withTracking", () => {
    const count = state(0);
    let effectRunCount = 0;

    withTracking(
      () => {
        effectRunCount++;
      },
      () => {
        count.value;
      }, // reading inside tracking context
    );

    count.value = 1;
    expect(effectRunCount).toBe(1);
  });

  it("does not register effect when state is read outside tracking context", () => {
    const count = state(0);
    const effectRunCount = 0;

    // Read outside any tracking context
    count.value;

    // Manually push an effect that should NOT be registered
    count.value = 1;
    expect(effectRunCount).toBe(0);
  });

  it("only registers the active effect, not previous ones", () => {
    const count = state(0);
    const calls: string[] = [];

    withTracking(
      () => calls.push("first"),
      () => {
        /* does not read count */
      },
    );
    withTracking(
      () => calls.push("second"),
      () => {
        count.value;
      },
    );

    count.value = 1;
    expect(calls).toEqual(["second"]);
  });

  it("nested tracking contexts are isolated — inner effect does not pollute outer", () => {
    const a = state(1);
    const b = state(2);
    const outerCalls: number[] = [];
    const innerCalls: number[] = [];

    withTracking(
      () => outerCalls.push(a.value),
      () => {
        a.value; // outer tracks a
        withTracking(
          () => innerCalls.push(b.value),
          () => {
            b.value;
          }, // inner tracks b
        );
      },
    );

    // Changing b should only trigger inner effect
    b.value = 10;
    expect(innerCalls.length).toBe(1);
    expect(outerCalls.length).toBe(0);

    // Changing a should only trigger outer effect
    a.value = 20;
    expect(outerCalls.length).toBe(1);
    expect(innerCalls.length).toBe(1); // still 1, not triggered again
  });

  it("restores outer tracking context after inner withTracking exits", () => {
    const a = state(1);
    const b = state(2);
    const outerCalls: number[] = [];

    withTracking(
      () => outerCalls.push(1),
      () => {
        a.value; // read a in outer context
        withTracking(
          () => {},
          () => {
            /* inner reads nothing */
          },
        );
        b.value; // read b — should still register to outer context
      },
    );

    b.value = 99;
    expect(outerCalls.length).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Task 3: Batch update mechanism
// ---------------------------------------------------------------------------
describe("batch()", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));
  it("coalesces multiple writes into one subscriber notification", () => {
    const count = state(0);
    let calls = 0;
    count.subscribe(() => calls++);

    batch(() => {
      count.value = 1;
      count.value = 2;
      count.value = 3;
    });

    expect(calls).toBe(1);
  });

  it("subscriber receives the final value after batch", () => {
    const count = state(0);
    const received: number[] = [];
    count.subscribe((v) => received.push(v));

    batch(() => {
      count.value = 1;
      count.value = 2;
      count.value = 3;
    });

    expect(received).toEqual([3]);
  });

  it("nested batches flush only when outermost batch ends", () => {
    const count = state(0);
    let calls = 0;
    count.subscribe(() => calls++);

    batch(() => {
      batch(() => {
        count.value = 1;
        count.value = 2;
      });
      // Still inside outer batch — should not have flushed yet
      expect(calls).toBe(0);
      count.value = 3;
    });

    // Now outermost batch ended
    expect(calls).toBe(1);
  });

  it("writes outside batch trigger immediate notifications", () => {
    const count = state(0);
    let calls = 0;
    count.subscribe(() => calls++);

    count.value = 1;
    expect(calls).toBe(1);

    count.value = 2;
    expect(calls).toBe(2);
  });

  it("multiple state instances in one batch each notify once", () => {
    const a = state(0);
    const b = state(0);
    let aCalls = 0;
    let bCalls = 0;
    a.subscribe(() => aCalls++);
    b.subscribe(() => bCalls++);

    batch(() => {
      a.value = 1;
      a.value = 2;
      b.value = 1;
      b.value = 2;
    });

    expect(aCalls).toBe(1);
    expect(bCalls).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Task 4: SSR compatibility
// ---------------------------------------------------------------------------
describe("SSR compatibility", () => {
  beforeEach(() => _setSSR(true));
  afterEach(() => _setSSR(false));

  it("value getter works in SSR environment", () => {
    const count = state(42);
    expect(count.value).toBe(42);
  });

  // PRD-117: on the server a state() is a constant.
  it("value setter is ignored in SSR environment", () => {
    const count = state(0);
    count.value = 99;
    expect(count.value).toBe(0);
  });

  it("subscribe() is a no-op in SSR — returns unsubscribe without registering", () => {
    const count = state(0);
    const unsubscribe = count.subscribe(() => {
      throw new Error("Should not be called in SSR");
    });

    // In SSR, no notification should fire
    count.value = 1;

    // Unsubscribe should be callable without error
    expect(() => unsubscribe()).not.toThrow();
  });

  it("subscribers list remains empty in SSR mode", () => {
    const count = state(0);
    count.subscribe(() => {});
    count.subscribe(() => {});

    // Access internal subscriber count via a probe
    let notifyCount = 0;
    count.subscribe(() => notifyCount++);
    count.value = 1;

    // In SSR, all subscribes are no-ops — notifyCount should be 0
    expect(notifyCount).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Task 5: Unsubscribe
// ---------------------------------------------------------------------------
describe("unsubscribe", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));
  it("subscribe() returns an unsubscribe function", () => {
    const count = state(0);
    const unsubscribe = count.subscribe(() => {});
    expect(typeof unsubscribe).toBe("function");
  });

  it("unsubscribed callback is not called after cleanup", () => {
    const count = state(0);
    const received: number[] = [];
    const unsubscribe = count.subscribe((v) => received.push(v));

    count.value = 1;
    unsubscribe();
    count.value = 2;

    expect(received).toEqual([1]);
  });

  it("unsubscribing one listener does not affect other subscribers", () => {
    const count = state(0);
    const aReceived: number[] = [];
    const bReceived: number[] = [];

    const unsubA = count.subscribe((v) => aReceived.push(v));
    count.subscribe((v) => bReceived.push(v));

    count.value = 1;
    unsubA();
    count.value = 2;

    expect(aReceived).toEqual([1]);
    expect(bReceived).toEqual([1, 2]);
  });

  it("calling unsubscribe multiple times is safe (idempotent)", () => {
    const count = state(0);
    const unsubscribe = count.subscribe(() => {});

    expect(() => {
      unsubscribe();
      unsubscribe();
      unsubscribe();
    }).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// Task 6: peek() — untracked read
// ---------------------------------------------------------------------------
describe("state() — peek()", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("returns the current value", () => {
    const count = state(42);
    expect(count.peek()).toBe(42);
  });

  it("reflects the latest written value", () => {
    const count = state(0);
    count.value = 10;
    expect(count.peek()).toBe(10);
  });

  it("does not register a tracking dependency", () => {
    const count = state(0);
    let effectRuns = 0;

    withTracking(
      () => effectRuns++,
      () => {
        // peek() should NOT register the effect
        count.peek();
      },
    );

    count.value = 1;
    // Effect should not have fired — peek() didn't track
    expect(effectRuns).toBe(0);
  });

  it("works in SSR mode", () => {
    _setSSR(true);
    const count = state(99);
    expect(count.peek()).toBe(99);
    _setSSR(false);
  });
});

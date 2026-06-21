import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { batch, compute, state, store } from "../../src";
import { _setSSR } from "../../src/reactivity/env";

beforeEach(() => _setSSR(false));
afterEach(() => _setSSR(true));

// ---------------------------------------------------------------------------
// Diamond / glitch — a → b, a → c, b+c → d
// ---------------------------------------------------------------------------
describe("edge-cases — diamond dependency", () => {
  it("subscriber fires exactly once after single state change", () => {
    const a = state(0);
    const b = compute(() => a.value * 2);
    const c = compute(() => a.value + 1);
    const d = compute(() => b.value + c.value);

    const notifications: number[] = [];
    d.subscribe((v) => notifications.push(v));

    a.value = 5;

    // d.value should be 10 + 6 = 16
    expect(d.value).toBe(16);
    // subscriber should fire exactly once with the final correct value
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toBe(16);
  });

  it("batch() prevents any intermediate diamond notifications", () => {
    const x = state(0);
    const y = state(0);
    const sum = compute(() => x.value + y.value);

    const notifications: number[] = [];
    sum.subscribe((v) => notifications.push(v));

    batch(() => {
      x.value = 3;
      y.value = 7;
    });

    expect(sum.value).toBe(10);
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toBe(10);
  });
});

// ---------------------------------------------------------------------------
// Long dependency chain — propagation through 5 levels
// ---------------------------------------------------------------------------
describe("edge-cases — long dependency chains", () => {
  it("value propagates correctly through 5-level chain", () => {
    const s = state(1);
    const c1 = compute(() => s.value + 1);
    const c2 = compute(() => c1.value * 2);
    const c3 = compute(() => c2.value - 1);
    const c4 = compute(() => c3.value + c1.value);
    const c5 = compute(() => c4.value * c1.value);

    // Initial: s=1, c1=2, c2=4, c3=3, c4=3+2=5, c5=5*2=10
    expect(c5.value).toBe(10);

    s.value = 3;
    // c1=4, c2=8, c3=7, c4=7+4=11, c5=11*4=44
    expect(c5.value).toBe(44);
  });

  it("chain subscriber fires after full propagation with correct value", () => {
    const s = state(0);
    const c1 = compute(() => s.value + 1);
    const c2 = compute(() => c1.value + 1);
    const c3 = compute(() => c2.value + 1);

    const seen: number[] = [];
    c3.subscribe((v) => seen.push(v));

    s.value = 10;
    // c1=11, c2=12, c3=13
    expect(seen[seen.length - 1]).toBe(13);
    expect(c3.value).toBe(13);
  });
});

// ---------------------------------------------------------------------------
// Conditional / dynamic dependencies
// ---------------------------------------------------------------------------
describe("edge-cases — conditional dependencies", () => {
  it("switching branches does not fire subscriber for old branch changes", () => {
    const flag = state(true);
    const a = state(1);
    const b = state(100);
    const c = compute(() => (flag.value ? a.value : b.value));

    let notifications = 0;
    c.subscribe(() => notifications++);

    expect(c.value).toBe(1);

    // Switch to b branch
    flag.value = false;
    notifications = 0;

    // Changing a must not re-trigger c — c no longer depends on a
    a.value = 999;
    expect(notifications).toBe(0);
    expect(c.value).toBe(100); // still reads from b
  });

  it("new branch dep is tracked after switch", () => {
    const flag = state(true);
    const a = state(1);
    const b = state(100);
    const c = compute(() => (flag.value ? a.value : b.value));

    const seen: number[] = [];
    c.subscribe((v) => seen.push(v));

    flag.value = false; // switches to b branch
    seen.length = 0;

    b.value = 200;
    expect(c.value).toBe(200);
    expect(seen).toContain(200);
  });

  it("compute with no-read condition evaluates lazily to correct value", () => {
    const flag = state(true);
    const a = state(42);
    // c depends on flag and conditionally on a
    const c = compute(() => (flag.value ? a.value : -1));

    flag.value = false;
    a.value = 999;

    // c never had a subscriber, so no eager re-eval happened
    // reading now should lazily compute: flag=false → -1
    expect(c.value).toBe(-1);
  });
});

// ---------------------------------------------------------------------------
// Nested compute() — outer is invalidated when inner dep changes
// ---------------------------------------------------------------------------
describe("edge-cases — nested compute", () => {
  it("outer compute re-evaluates when inner compute's dep changes", () => {
    const s = state(1);
    const inner = compute(() => s.value * 10);
    const outer = compute(() => inner.value + 1);

    expect(outer.value).toBe(11);
    s.value = 5;
    expect(outer.value).toBe(51);
  });

  it("outer subscriber fires after inner dep change", () => {
    const s = state(0);
    const inner = compute(() => s.value + 1);
    const outer = compute(() => inner.value * 2);

    const seen: number[] = [];
    outer.subscribe((v) => seen.push(v));

    s.value = 4; // inner=5, outer=10
    expect(outer.value).toBe(10);
    expect(seen[seen.length - 1]).toBe(10);
  });
});

// ---------------------------------------------------------------------------
// Subscribe / unsubscribe lifecycle
// ---------------------------------------------------------------------------
describe("edge-cases — subscribe / unsubscribe", () => {
  it("unsubscribing mid-notification does not cause errors", () => {
    const s = state(0);
    let count = 0;
    let unsub!: () => void;

    unsub = s.subscribe(() => {
      count++;
      unsub(); // remove self on first call
    });

    s.value = 1; // fires once, removes itself
    s.value = 2; // must not fire
    s.value = 3;

    expect(count).toBe(1);
  });

  it("subscriber receives correct value after multiple rapid writes", () => {
    const s = state(0);
    const seen: number[] = [];
    s.subscribe((v) => seen.push(v));

    s.value = 1;
    s.value = 2;
    s.value = 3;

    expect(seen).toEqual([1, 2, 3]);
    expect(s.value).toBe(3);
  });

  it("compute subscriber receives correct value after rapid dep changes", () => {
    const s = state(0);
    const c = compute(() => s.value * 2);
    const seen: number[] = [];
    c.subscribe((v) => seen.push(v));

    s.value = 1;
    s.value = 2;
    s.value = 3;

    // Each write triggers: 2, 4, 6
    expect(seen[seen.length - 1]).toBe(6);
    expect(c.value).toBe(6);
  });

  it("same-value write does not fire subscriber", () => {
    const s = state("hello");
    let count = 0;
    s.subscribe(() => count++);

    s.value = "hello"; // same reference
    expect(count).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// store() — array mutations and path isolation
// ---------------------------------------------------------------------------
describe("edge-cases — store() array mutations", () => {
  it("push() notifies length subscribers", () => {
    const list = store<number[]>([1, 2, 3]);
    const lengthC = compute(() => list.length);

    const seen: number[] = [];
    lengthC.subscribe((v) => seen.push(v));
    lengthC.value; // prime

    list.push(4);
    expect(list.length).toBe(4);
    expect(lengthC.value).toBe(4);
    expect(seen).toContain(4);
  });

  it("push() does not notify unrelated property subscribers", () => {
    const data = store({ items: [1, 2, 3], label: "test" });
    const labelC = compute(() => data.label);

    let notified = false;
    labelC.subscribe(() => {
      notified = true;
    });
    labelC.value; // prime

    (data.items as number[]).push(99);
    expect(notified).toBe(false);
    expect(data.label).toBe("test");
  });

  it("direct index assignment notifies index and length when out-of-bounds", () => {
    const arr = store<number[]>([10, 20]);
    const lenC = compute(() => arr.length);
    const seen: number[] = [];
    lenC.subscribe((v) => seen.push(v));
    lenC.value; // prime

    arr[2] = 30; // extends array
    expect(arr.length).toBe(3);
    expect(lenC.value).toBe(3);
    expect(seen).toContain(3);
  });

  it("compute over array map re-runs after mutation", () => {
    const items = store<string[]>(["a", "b"]);
    const upper = compute(() => (items as string[]).map((x: string) => x.toUpperCase()).join(","));

    expect(upper.value).toBe("A,B");

    items[0] = "z";
    expect(upper.value).toBe("Z,B");
  });

  it("nested store object mutation notifies only the changed path", () => {
    const user = store({ name: { first: "John", last: "Doe" }, age: 30 });
    const firstName = compute(() => user.name.first);
    const age = compute(() => user.age);

    let ageNotified = false;
    age.subscribe(() => {
      ageNotified = true;
    });
    age.value; // prime

    user.name.first = "Jane";
    expect(firstName.value).toBe("Jane");
    expect(ageNotified).toBe(false); // age unchanged
  });
});

// ---------------------------------------------------------------------------
// Subscriber triggering state write (potential infinite loop)
// ---------------------------------------------------------------------------
describe("edge-cases — subscriber side effects", () => {
  it("subscriber writing to a different state does not cause infinite loop", () => {
    const a = state(0);
    const b = state(0);

    // When a changes, update b — b is independent so no cycle
    a.subscribe((v) => {
      b.value = v * 2;
    });

    a.value = 5;
    expect(b.value).toBe(10);
    a.value = 3;
    expect(b.value).toBe(6);
  });

  it("batch() collapses multiple dep writes into single compute notification", () => {
    const x = state(1);
    const y = state(2);
    const z = state(3);
    const total = compute(() => x.value + y.value + z.value);

    const seen: number[] = [];
    total.subscribe((v) => seen.push(v));

    batch(() => {
      x.value = 10;
      y.value = 20;
      z.value = 30;
    });

    expect(total.value).toBe(60);
    // With proper batching, only 1 notification should occur
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBe(60);
  });
});

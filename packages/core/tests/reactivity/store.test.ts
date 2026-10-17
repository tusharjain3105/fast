import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { batch } from "../../src/reactivity/batch";
import { withTracking } from "../../src/reactivity/context";
import { _setSSR } from "../../src/reactivity/env";
import { store } from "../../src/reactivity/store";

// All non-SSR tests run in browser mode
beforeEach(() => _setSSR(false));
afterEach(() => _setSSR(true));

// ---------------------------------------------------------------------------
// Task 1: Shallow Proxy — property-level get/set tracking
// ---------------------------------------------------------------------------
describe("store() — property-level tracking", () => {
  it("returns direct property access without .value wrapper", () => {
    const user = store({ first: "John", last: "Doe" });
    expect(user.first).toBe("John");
    expect(user.last).toBe("Doe");
  });

  it("property mutation updates the value", () => {
    const user = store({ first: "John" });
    user.first = "Jane";
    expect(user.first).toBe("Jane");
  });

  it("registers effect for a property read inside withTracking", () => {
    const user = store({ first: "John", last: "Doe" });
    let runs = 0;
    withTracking(
      () => runs++,
      () => {
        user.first;
      },
    );

    user.first = "Jane";
    expect(runs).toBe(1);
  });

  it("mutating property A does NOT notify effect that only reads property B", () => {
    const user = store({ first: "John", last: "Doe" });
    let firstRuns = 0;
    let lastRuns = 0;

    withTracking(
      () => firstRuns++,
      () => {
        user.first;
      },
    );
    withTracking(
      () => lastRuns++,
      () => {
        user.last;
      },
    );

    user.first = "Jane";
    expect(firstRuns).toBe(1);
    expect(lastRuns).toBe(0);

    user.last = "Smith";
    expect(firstRuns).toBe(1);
    expect(lastRuns).toBe(1);
  });

  it("does not notify if property set to same value", () => {
    const user = store({ count: 0 });
    let runs = 0;
    withTracking(
      () => runs++,
      () => {
        user.count;
      },
    );

    user.count = 0;
    expect(runs).toBe(0);
  });

  it("TypeScript type is preserved — no Proxy type leakage", () => {
    const user = store({ age: 30 });
    // TypeScript compile-time check: age should be number
    const age: number = user.age;
    expect(age).toBe(30);
  });

  it("supports batch() — multiple writes to same property notify once", () => {
    const user = store({ count: 0 });
    let runs = 0;
    withTracking(
      () => runs++,
      () => {
        user.count;
      },
    );

    batch(() => {
      user.count = 1;
      user.count = 2;
      user.count = 3;
    });

    expect(runs).toBe(1);
    expect(user.count).toBe(3);
  });
});

// ---------------------------------------------------------------------------
// Task 2: Deep recursive proxying
// ---------------------------------------------------------------------------
describe("store() — deep recursive proxying", () => {
  it("tracks nested property access with full path", () => {
    const user = store({ address: { city: "NYC", zip: "10001" } });
    let runs = 0;
    withTracking(
      () => runs++,
      () => {
        user.address.city;
      },
    );

    user.address.city = "LA";
    expect(runs).toBe(1);
  });

  it("mutating address.city does NOT notify effect reading address.zip", () => {
    const user = store({ address: { city: "NYC", zip: "10001" } });
    let cityRuns = 0;
    let zipRuns = 0;

    withTracking(
      () => cityRuns++,
      () => {
        user.address.city;
      },
    );
    withTracking(
      () => zipRuns++,
      () => {
        user.address.zip;
      },
    );

    user.address.city = "LA";
    expect(cityRuns).toBe(1);
    expect(zipRuns).toBe(0);
  });

  it("supports three levels of nesting", () => {
    const data = store({ a: { b: { c: 42 } } });
    let runs = 0;
    withTracking(
      () => runs++,
      () => {
        data.a.b.c;
      },
    );

    data.a.b.c = 99;
    expect(runs).toBe(1);
    expect(data.a.b.c).toBe(99);
  });

  it("lazy proxying — child proxy is only created when property is accessed", () => {
    const user = store({ address: { city: "NYC" }, profile: { bio: "dev" } });
    let profileRuns = 0;

    // Only track profile.bio — never access address
    withTracking(
      () => profileRuns++,
      () => {
        user.profile.bio;
      },
    );

    // Mutating address.city should NOT trigger profile.bio effect
    user.address.city = "LA";
    expect(profileRuns).toBe(0);

    // Mutating profile.bio should trigger
    user.profile.bio = "engineer";
    expect(profileRuns).toBe(1);
  });

  it("tracks top-level object property replacement", () => {
    const user = store({ address: { city: "NYC" } });
    let runs = 0;
    withTracking(
      () => runs++,
      () => {
        user.address;
      },
    );

    // Replace entire address object
    user.address = { city: "LA" };
    expect(runs).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Task 3: Array-specific Proxy handling
// ---------------------------------------------------------------------------
describe("store() — array tracking", () => {
  it("tracks array index access", () => {
    const list = store(["a", "b", "c"]);
    let runs = 0;
    withTracking(
      () => runs++,
      () => {
        list[0];
      },
    );

    list[0] = "z";
    expect(runs).toBe(1);
    expect(list[0]).toBe("z");
  });

  it("tracks array length", () => {
    const list = store(["a", "b", "c"]);
    let runs = 0;
    withTracking(
      () => runs++,
      () => {
        list.length;
      },
    );

    list.push("d");
    expect(runs).toBe(1);
  });

  it("list[0] = 'z' does NOT notify effect reading list[1]", () => {
    const list = store(["a", "b", "c"]);
    let index0Runs = 0;
    let index1Runs = 0;

    withTracking(
      () => index0Runs++,
      () => {
        list[0];
      },
    );
    withTracking(
      () => index1Runs++,
      () => {
        list[1];
      },
    );

    list[0] = "z";
    expect(index0Runs).toBe(1);
    expect(index1Runs).toBe(0);
  });

  it("list[0] = 'z' does NOT notify effect reading list.length", () => {
    const list = store(["a", "b", "c"]);
    let indexRuns = 0;
    let lengthRuns = 0;

    withTracking(
      () => indexRuns++,
      () => {
        list[0];
      },
    );
    withTracking(
      () => lengthRuns++,
      () => {
        list.length;
      },
    );

    list[0] = "z";
    expect(indexRuns).toBe(1);
    expect(lengthRuns).toBe(0);
  });

  it("push() notifies length subscribers", () => {
    const list = store(["a", "b"]);
    let lengthRuns = 0;
    withTracking(
      () => lengthRuns++,
      () => {
        list.length;
      },
    );

    list.push("c");
    expect(lengthRuns).toBeGreaterThanOrEqual(1);
    expect(list.length).toBe(3);
  });

  it("pop() notifies length subscribers", () => {
    const list = store(["a", "b", "c"]);
    let lengthRuns = 0;
    withTracking(
      () => lengthRuns++,
      () => {
        list.length;
      },
    );

    list.pop();
    expect(lengthRuns).toBeGreaterThanOrEqual(1);
    expect(list.length).toBe(2);
  });

  it("for...of iteration tracks indices and length reactively", () => {
    const list = store([1, 2, 3]);
    const collected: number[] = [];
    let runs = 0;

    withTracking(
      () => {
        runs++;
        collected.length = 0;
        for (const item of list) collected.push(item);
      },
      () => {
        for (const item of list) collected.push(item);
      },
    );

    list[0] = 99;
    // Effect re-ran because index 0 was tracked
    expect(runs).toBeGreaterThanOrEqual(1);
  });
});

// ---------------------------------------------------------------------------
// Task 4: { shallow: true } option
// ---------------------------------------------------------------------------
describe("store() — shallow option", () => {
  it("shallow store tracks top-level property mutations", () => {
    const user = store({ first: "John" }, { shallow: true });
    let runs = 0;
    withTracking(
      () => runs++,
      () => {
        user.first;
      },
    );

    user.first = "Jane";
    expect(runs).toBe(1);
  });

  it("shallow store returns raw nested object (not a proxy)", () => {
    const address = { city: "NYC" };
    const user = store({ address }, { shallow: true });

    // Accessing nested property should return the raw object, not a proxy
    // We verify by checking that mutations to address.city do NOT trigger
    let runs = 0;
    withTracking(
      () => runs++,
      () => {
        user.address.city;
      },
    );

    user.address.city = "LA";
    // Should NOT trigger because nested proxy was not created
    expect(runs).toBe(0);
  });

  it("shallow store top-level object replacement triggers", () => {
    const user = store({ address: { city: "NYC" } }, { shallow: true });
    let runs = 0;
    withTracking(
      () => runs++,
      () => {
        user.address;
      },
    );

    user.address = { city: "LA" };
    expect(runs).toBe(1);
  });

  it("TypeScript overload accepts options argument", () => {
    // Compile-time check — store accepts second options argument
    const s = store({ x: 1 }, { shallow: true });
    const val: number = s.x;
    expect(val).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Task 5: Proxy cache — same Proxy instance on repeated access
// ---------------------------------------------------------------------------
describe("store() — proxy cache", () => {
  it("accessing nested object twice returns same Proxy reference", () => {
    const user = store({ address: { city: "NYC" } });
    const ref1 = user.address;
    const ref2 = user.address;
    expect(ref1).toBe(ref2);
  });

  it("proxy cache does not share across different store() instances", () => {
    const address = { city: "NYC" };
    const userA = store({ address });
    const userB = store({ address });

    // Both should work independently
    let aRuns = 0;
    let bRuns = 0;
    withTracking(
      () => aRuns++,
      () => {
        userA.address.city;
      },
    );
    withTracking(
      () => bRuns++,
      () => {
        userB.address.city;
      },
    );

    userA.address.city = "LA";
    expect(aRuns).toBe(1);
    expect(bRuns).toBe(0);
  });

  it("deep nested same reference returns same Proxy", () => {
    const data = store({ a: { b: { c: 1 } } });
    const ref1 = data.a.b;
    const ref2 = data.a.b;
    expect(ref1).toBe(ref2);
  });

  // PRD-117: on the server a store() is a constant.
  it("SSR mode — mutations are ignored and effects are not registered", () => {
    _setSSR(true);
    const user = store({ first: "John" });
    let runs = 0;

    withTracking(
      () => runs++,
      () => {
        user.first;
      },
    );
    user.first = "Jane";

    expect(user.first).toBe("John"); // mutation ignored
    expect(runs).toBe(0); // no effect registered in SSR
    _setSSR(false);
  });
});

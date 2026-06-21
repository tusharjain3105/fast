import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _setSSR, state } from "@fast/core";

import { query } from "../../src/reactivity/query";

// query() exposes reactive State<> signals (data/loading/error/status); read
// the current value via `.value`. `status` is the state-machine field
// ("loading" | "success" | "error").

// ---------------------------------------------------------------------------
// Task 1: query() factory — initial state, success, error transitions
// ---------------------------------------------------------------------------
describe("query() — basic state transitions", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("initial state is 'loading' on first call", () => {
    const q = query(async (_signal) => "hello");
    expect(q.status.value).toBe("loading");
    expect(q.loading.value).toBe(true);
    expect(q.data.value).toBeNull();
    expect(q.error.value).toBeNull();
  });

  it("transitions to 'success' with data after getter resolves", async () => {
    const q = query(async (_signal) => "hello");
    await Promise.resolve();
    await Promise.resolve();
    expect(q.status.value).toBe("success");
    expect(q.data.value).toBe("hello");
    expect(q.loading.value).toBe(false);
    expect(q.error.value).toBeNull();
  });

  it("transitions to 'error' with Error object on rejection", async () => {
    const q = query(async (_signal) => {
      throw new Error("fetch failed");
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(q.status.value).toBe("error");
    expect(q.error.value).toBeInstanceOf(Error);
    expect(q.error.value?.message).toBe("fetch failed");
    expect(q.loading.value).toBe(false);
  });

  it("wraps non-Error rejections into Error objects", async () => {
    const q = query(async (_signal) => {
      throw "plain string error";
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(q.status.value).toBe("error");
    expect(q.error.value).toBeInstanceOf(Error);
  });

  it("re-runs when a reactive dep changes", async () => {
    const id = state("1");
    let callCount = 0;
    const q = query(async (_signal) => {
      callCount++;
      return `user-${id.value}`;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(q.data.value).toBe("user-1");

    id.value = "2";
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(callCount).toBeGreaterThanOrEqual(2);
    expect(q.data.value).toBe("user-2");
  });
});

// ---------------------------------------------------------------------------
// Task 2: Discriminated union type state machine
// ---------------------------------------------------------------------------
describe("query() — state machine / discriminated types", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("data is null while in loading state", () => {
    const q = query(async (_signal) => 42);
    expect(q.status.value).toBe("loading");
    expect(q.data.value).toBeNull();
  });

  it("data is T (non-null) in success state", async () => {
    const q = query(async (_signal) => 42);
    await Promise.resolve();
    await Promise.resolve();
    expect(q.status.value).toBe("success");
    expect(q.data.value).toBe(42);
    expect(q.data.value).not.toBeNull();
  });

  it("error is null in loading and success states", async () => {
    const q = query(async (_signal) => "ok");
    expect(q.error.value).toBeNull();
    await Promise.resolve();
    await Promise.resolve();
    expect(q.error.value).toBeNull();
  });

  it("error is Error in 'error' state, data is null", async () => {
    const q = query(async (_signal) => {
      throw new Error("oops");
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(q.status.value).toBe("error");
    expect(q.error.value).toBeInstanceOf(Error);
    expect(q.data.value).toBeNull();
  });

  it("loading flag mirrors state transitions", async () => {
    const q = query(async (_signal) => "v");
    expect(q.loading.value).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(q.loading.value).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Task 3: Stale-while-revalidate
// ---------------------------------------------------------------------------
describe("query() — stale-while-revalidate", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("previous data stays visible when re-fetch begins", async () => {
    const dep = state("a");
    const q = query(async (_signal) => `result-${dep.value}`);
    await Promise.resolve();
    await Promise.resolve();
    expect(q.data.value).toBe("result-a");

    dep.value = "b";
    // loading triggered — data should still be 'result-a'
    expect(q.status.value).toBe("loading");
    expect(q.data.value).toBe("result-a");
  });

  it("data is null on first load (no previous data)", () => {
    const q = query(async (_signal) => "first");
    expect(q.status.value).toBe("loading");
    expect(q.data.value).toBeNull();
  });

  it("data remains non-null during re-fetch after success", async () => {
    const dep = state("v1");
    const q = query(async (_signal) => dep.value);
    await Promise.resolve();
    await Promise.resolve();
    expect(q.data.value).toBe("v1");

    dep.value = "v2";
    // Still loading but has stale data
    expect(q.data.value).toBe("v1");

    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(q.data.value).toBe("v2");
    expect(q.status.value).toBe("success");
  });

  it("error state keeps last successful data", async () => {
    const dep = state("ok");
    const q = query(async (_signal) => {
      if (dep.value === "fail") throw new Error("boom");
      return dep.value;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(q.data.value).toBe("ok");

    dep.value = "fail";
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(q.status.value).toBe("error");
    // Last good data is kept
    expect(q.data.value).toBe("ok");
  });
});

// ---------------------------------------------------------------------------
// Task 4: AbortController cancellation
// ---------------------------------------------------------------------------
describe("query() — AbortController cancellation", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("aborted fetch does not set state to 'error'", async () => {
    const dep = state("v1");
    let resolveFirst!: (v: string) => void;

    const q = query(async (signal) => {
      // Read dep synchronously so it is tracked — dep change will abort this fetch.
      void dep.value;
      return new Promise<string>((res, rej) => {
        // Only capture the resolver from the first run; the second run's resolver
        // is irrelevant for this test.
        if (!resolveFirst) resolveFirst = res;
        signal.addEventListener("abort", () => rej(new DOMException("Aborted", "AbortError")));
      });
    });

    // Trigger re-run which aborts the first fetch (dep is tracked above)
    dep.value = "v2";
    await Promise.resolve();

    // Resolve the aborted fetch — should be ignored
    resolveFirst("old data");
    await Promise.resolve();
    await Promise.resolve();

    // Should NOT be in error state
    expect(q.status.value).not.toBe("error");
    expect(q.data.value).not.toBe("old data");
  });

  it("resolved data from aborted fetch is never applied", async () => {
    const dep = state("1");
    let resolveSlowFetch!: (v: string) => void;

    const q = query(async (signal) => {
      if (dep.value === "1") {
        // Slow first fetch
        return new Promise<string>((res, rej) => {
          resolveSlowFetch = res;
          signal.addEventListener("abort", () => rej(new DOMException("Aborted", "AbortError")));
        });
      }
      return "fast-result";
    });

    // Change dep before slow fetch resolves — aborts slow, starts fast
    dep.value = "2";
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    // Fast fetch resolved
    expect(q.data.value).toBe("fast-result");

    // Now resolve the stale aborted fetch — must not overwrite
    resolveSlowFetch("stale");
    await Promise.resolve();
    expect(q.data.value).toBe("fast-result");
  });
});

// ---------------------------------------------------------------------------
// Task 5: refetch() and mutate()
// ---------------------------------------------------------------------------
describe("query() — refetch() and mutate()", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("refetch() re-triggers the getter", async () => {
    let callCount = 0;
    const q = query(async (_signal) => {
      callCount++;
      return callCount;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(callCount).toBe(1);

    q.refetch();
    await Promise.resolve();
    await Promise.resolve();
    expect(callCount).toBe(2);
  });

  it("refetch() updates data with fresh result", async () => {
    let value = 1;
    const q = query(async (_signal) => value);
    await Promise.resolve();
    await Promise.resolve();
    expect(q.data.value).toBe(1);

    value = 2;
    q.refetch();
    await Promise.resolve();
    await Promise.resolve();
    expect(q.data.value).toBe(2);
  });

  it("mutate() updates data immediately (optimistic update)", async () => {
    const q = query(async (_signal) => "original");
    await Promise.resolve();
    await Promise.resolve();
    expect(q.data.value).toBe("original");

    q.mutate("optimistic");
    expect(q.data.value).toBe("optimistic");
    expect(q.status.value).toBe("success");
  });

  it("mutate() reverts to pre-mutate data on background refetch error", async () => {
    let shouldFail = false;
    const q = query(async (_signal) => {
      if (shouldFail) throw new Error("refetch failed");
      return "original";
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(q.data.value).toBe("original");

    shouldFail = true;
    q.mutate("optimistic");
    expect(q.data.value).toBe("optimistic");

    // Wait for background refetch to fail and revert
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(q.status.value).toBe("error");
    expect(q.data.value).toBe("original"); // reverted
  });

  it("mutate() does not flash loading state", async () => {
    const q = query(async (_signal) => "data");
    await Promise.resolve();
    await Promise.resolve();

    q.mutate("new");
    // State should be 'success' immediately, not 'loading'
    expect(q.status.value).toBe("success");
    expect(q.loading.value).toBe(false);
    expect(q.data.value).toBe("new");
  });
});

import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { compute, h, Show, state } from "@fast/core";

import { _countSubscribers, _subscriberCount } from "../../src/reactivity/context";
import { _setSSR } from "../../src/reactivity/env";
import { query } from "../../src/reactivity/query";

// PRD-141 task 3 (FR3): query().dispose() stops re-runs, aborts the request in
// flight and ignores late results; the last values stay readable.

const settle = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await Promise.resolve();
};

interface Pending<T> {
  signal: AbortSignal;
  resolve: (value: T) => void;
  reject: (err: Error) => void;
}

// A getter whose every call stays in flight until the test settles it.
function controllable<T>(dep?: { readonly value: unknown }): {
  getter: (signal: AbortSignal) => Promise<T>;
  calls: Pending<T>[];
} {
  const calls: Pending<T>[] = [];
  const getter = (signal: AbortSignal): Promise<T> => {
    void dep?.value;
    return new Promise<T>((resolve, reject) => {
      calls.push({ signal, resolve, reject });
    });
  };
  return { getter, calls };
}

// ---------------------------------------------------------------------------
// Task 3: dispose()
// ---------------------------------------------------------------------------

describe("query(): dispose()", () => {
  beforeEach(() => {
    _setSSR(false);
    _countSubscribers(true);
  });
  afterEach(() => {
    _countSubscribers(false);
    _setSSR(true);
  });

  it("aborts the request in flight and ignores its late result", async () => {
    const { getter, calls } = controllable<string>();
    const q = query(getter);
    q.dispose();
    expect(calls[0]?.signal.aborted).toBe(true);

    calls[0]?.resolve("late");
    await settle();
    expect(q.data.value).toBeNull();
    // Never settled: loading stops, the status stays where it was.
    expect(q.loading.value).toBe(false);
    expect(q.status.value).toBe("loading");
  });

  it("ignores a late failure", async () => {
    const { getter, calls } = controllable<string>();
    const q = query(getter);
    q.dispose();
    calls[0]?.reject(new Error("late"));
    await settle();
    expect(q.error.value).toBeNull();
    expect(q.loading.value).toBe(false);
  });

  it("keeps the last values readable", async () => {
    const { getter, calls } = controllable<string>();
    const q = query(getter);
    calls[0]?.resolve("first");
    await settle();
    q.dispose();
    expect(q.data.value).toBe("first");
    expect(q.status.value).toBe("success");
    expect(q.loading.value).toBe(false);
    expect(q.error.value).toBeNull();
  });

  it("keeps the last settled status and data when a re-run is in flight", async () => {
    const dep = state(0);
    const { getter, calls } = controllable<number>(dep);
    const q = query(getter);
    calls[0]?.resolve(1);
    await settle();
    dep.value = 1;
    expect(q.loading.value).toBe(true);

    q.dispose();
    expect(calls[1]?.signal.aborted).toBe(true);
    expect(q.loading.value).toBe(false);
    expect(q.status.value).toBe("success");
    expect(q.data.value).toBe(1);
  });

  it("stops re-running and leaves its dependencies' subscriber sets", async () => {
    const dep = state(0);
    const { getter, calls } = controllable<number>(dep);
    const q = query(getter);
    expect(_subscriberCount(dep)).toBe(1);

    q.dispose();
    expect(_subscriberCount(dep)).toBe(0);
    dep.value = 1;
    dep.value = 2;
    expect(calls.length).toBe(1);
  });

  it("calling it twice is safe", async () => {
    const { getter, calls } = controllable<string>();
    const q = query(getter);
    calls[0]?.resolve("ok");
    await settle();
    q.dispose();
    expect(() => q.dispose()).not.toThrow();
    expect(q.data.value).toBe("ok");
    expect(q.status.value).toBe("success");
  });

  it("refetch() after dispose does nothing", async () => {
    const { getter, calls } = controllable<string>();
    const q = query(getter);
    calls[0]?.resolve("ok");
    await settle();
    q.dispose();
    q.refetch();
    expect(calls.length).toBe(1);
    expect(q.loading.value).toBe(false);
    expect(q.data.value).toBe("ok");
  });

  it("mutate() after dispose sets the value and fetches nothing", async () => {
    const { getter, calls } = controllable<string>();
    const q = query(getter);
    calls[0]?.resolve("ok");
    await settle();
    q.dispose();
    q.mutate("local");
    await settle();
    expect(calls.length).toBe(1);
    expect(q.data.value).toBe("local");
    expect(q.status.value).toBe("success");
  });

  it("aborts mutate()'s background refetch and ignores its result", async () => {
    const { getter, calls } = controllable<string>();
    const q = query(getter);
    calls[0]?.resolve("ok");
    await settle();
    q.mutate("optimistic");
    expect(calls.length).toBe(2);

    q.dispose();
    expect(calls[1]?.signal.aborted).toBe(true);
    calls[1]?.resolve("server");
    await settle();
    expect(q.data.value).toBe("optimistic");
  });

  it("a query disposed by hand and then by its branch closing is disposed once, safely", () => {
    const { getter, calls } = controllable<string>();
    let q!: ReturnType<typeof query<string>>;
    const open = state(true);
    const container = document.createElement("div");
    container.appendChild(
      Show({
        when: open,
        children: () => {
          q = query(getter);
          return h("p", null, "q");
        },
      }),
    );
    q.dispose();
    expect(calls[0]?.signal.aborted).toBe(true);
    expect(() => {
      open.value = false;
    }).not.toThrow();
    expect(q.loading.value).toBe(false);
  });

  it("disposing a query made inside a branch leaves the branch running", () => {
    const dep = state(0);
    let q!: ReturnType<typeof query<number>>;
    let renders = 0;
    const open = state(true);
    const container = document.createElement("div");
    container.appendChild(
      Show({
        when: open,
        children: () => {
          q = query(controllable<number>(dep).getter);
          const shown = compute(() => {
            renders++;
            return dep.value;
          });
          return h("p", null, shown);
        },
      }),
    );
    q.dispose();
    const before = renders;
    dep.value = 1;
    expect(renders).toBe(before + 1);
    open.value = false;
  });
});

describe("query(): dispose() on the server", () => {
  it("SSR mode: disposing does nothing, the request's result still arrives", async () => {
    _setSSR(true);
    const q = query(async () => "server");
    q.dispose();
    await q._ssrPromise;
    expect(q.data.value).toBe("server");
    expect(q.status.value).toBe("success");
  });
});

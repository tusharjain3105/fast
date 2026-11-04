import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { h, Show, state } from "@fast/core";

import { _countSubscribers, _subscriberCount } from "../../src/reactivity/context";
import { _setSSR } from "../../src/reactivity/env";
import { _resetSharedQueries, _sharedQueryCount, query } from "../../src/reactivity/query";

// PRD-139: queries with the same key share one request and one result.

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
// Task 1: one request, one result, in the browser
// ---------------------------------------------------------------------------

describe("query(): sharing by key in the browser", () => {
  beforeEach(() => {
    _setSSR(false);
    _countSubscribers(true);
  });
  afterEach(() => {
    _resetSharedQueries();
    _countSubscribers(false);
    _setSSR(true);
  });

  it("two queries with one key make one request", () => {
    const first = controllable<string>();
    const second = controllable<string>();
    query(first.getter, { key: "me" });
    query(second.getter, { key: "me" });
    expect(first.calls.length).toBe(1);
    expect(second.calls.length).toBe(0);
  });

  it("both read the same data, loading, error and status", async () => {
    const { getter, calls } = controllable<string>();
    const a = query(getter, { key: "me" });
    const b = query(getter, { key: "me" });
    expect(b.loading.value).toBe(true);
    expect(b.status.value).toBe("loading");

    calls[0]?.resolve("ann");
    await settle();
    for (const q of [a, b]) {
      expect(q.data.value).toBe("ann");
      expect(q.loading.value).toBe(false);
      expect(q.status.value).toBe("success");
      expect(q.error.value).toBeNull();
    }
  });

  it("an error reaches every sharing query", async () => {
    const { getter, calls } = controllable<string>();
    const a = query(getter, { key: "me" });
    const b = query(getter, { key: "me" });
    calls[0]?.reject(new Error("down"));
    await settle();
    expect(a.error.value?.message).toBe("down");
    expect(b.error.value?.message).toBe("down");
    expect(b.status.value).toBe("error");
  });

  it("a query joining after the result arrived reads it without a request", async () => {
    const { getter, calls } = controllable<string>();
    query(getter, { key: "me" });
    calls[0]?.resolve("ann");
    await settle();
    const late = query(getter, { key: "me" });
    expect(late.data.value).toBe("ann");
    expect(late.status.value).toBe("success");
    expect(calls.length).toBe(1);
  });

  it("refetch() on any of them makes one request and updates all", async () => {
    const { getter, calls } = controllable<string>();
    const a = query(getter, { key: "me" });
    const b = query(getter, { key: "me" });
    calls[0]?.resolve("ann");
    await settle();

    b.refetch();
    expect(calls.length).toBe(2);
    expect(a.loading.value).toBe(true);
    calls[1]?.resolve("bob");
    await settle();
    expect(a.data.value).toBe("bob");
    expect(b.data.value).toBe("bob");
  });

  it("a refetch replacing a run aborts the run it replaces", async () => {
    const { getter, calls } = controllable<string>();
    const a = query(getter, { key: "me" });
    query(getter, { key: "me" });
    a.refetch();
    expect(calls[0]?.signal.aborted).toBe(true);
    expect(calls[1]?.signal.aborted).toBe(false);
  });

  it("mutate() on any of them updates all and refetches once", async () => {
    const { getter, calls } = controllable<string>();
    const a = query(getter, { key: "me" });
    const b = query(getter, { key: "me" });
    calls[0]?.resolve("ann");
    await settle();

    b.mutate("optimistic");
    expect(a.data.value).toBe("optimistic");
    expect(calls.length).toBe(2);
    calls[1]?.resolve("server");
    await settle();
    expect(a.data.value).toBe("server");
    expect(b.data.value).toBe("server");
  });

  it("the first query's dependencies re-run the shared request for all", async () => {
    const dep = state(0);
    const first = controllable<number>(dep);
    const a = query(first.getter, { key: "n" });
    const b = query(controllable<number>().getter, { key: "n" });
    first.calls[0]?.resolve(0);
    await settle();

    dep.value = 1;
    expect(first.calls.length).toBe(2);
    first.calls[1]?.resolve(1);
    await settle();
    expect(a.data.value).toBe(1);
    expect(b.data.value).toBe(1);
  });

  it("disposing one of two keeps the request running for the other", async () => {
    const { getter, calls } = controllable<string>();
    const a = query(getter, { key: "me" });
    const b = query(getter, { key: "me" });
    a.dispose();
    expect(calls[0]?.signal.aborted).toBe(false);
    expect(b.loading.value).toBe(true);

    calls[0]?.resolve("ann");
    await settle();
    expect(b.data.value).toBe("ann");
    expect(_sharedQueryCount()).toBe(1);
  });

  it("disposing the last one aborts the request in flight and drops the entry", () => {
    const { getter, calls } = controllable<string>();
    const a = query(getter, { key: "me" });
    const b = query(getter, { key: "me" });
    a.dispose();
    b.dispose();
    expect(calls[0]?.signal.aborted).toBe(true);
    expect(_sharedQueryCount()).toBe(0);
    expect(b.loading.value).toBe(false);
  });

  it("disposing the last one leaves the dependencies' subscriber sets", () => {
    const dep = state(0);
    const { getter } = controllable<number>(dep);
    const a = query(getter, { key: "n" });
    const b = query(getter, { key: "n" });
    expect(_subscriberCount(dep)).toBe(1);
    a.dispose();
    expect(_subscriberCount(dep)).toBe(1);
    b.dispose();
    expect(_subscriberCount(dep)).toBe(0);
  });

  it("disposing one twice does not drop the others' membership", () => {
    const { getter, calls } = controllable<string>();
    const a = query(getter, { key: "me" });
    query(getter, { key: "me" });
    a.dispose();
    a.dispose();
    expect(calls[0]?.signal.aborted).toBe(false);
    expect(_sharedQueryCount()).toBe(1);
  });

  it("a disposed query's refetch() does nothing to the shared entry", () => {
    const { getter, calls } = controllable<string>();
    const a = query(getter, { key: "me" });
    query(getter, { key: "me" });
    a.dispose();
    a.refetch();
    expect(calls.length).toBe(1);
  });

  it("mutate() on a disposed query while others are live writes the shared entry, no refetch", async () => {
    const { getter, calls } = controllable<string>();
    const a = query(getter, { key: "me" });
    const b = query(getter, { key: "me" });
    calls[0]?.resolve("ann");
    await settle();

    a.dispose();
    a.mutate("local");
    expect(b.data.value).toBe("local");
    expect(b.status.value).toBe("success");
    expect(calls.length).toBe(1);
    expect(_sharedQueryCount()).toBe(1);
  });

  it("disposing all while the request is rejecting leaves no entry and no error", async () => {
    const { getter, calls } = controllable<string>();
    const a = query(getter, { key: "me" });
    const b = query(getter, { key: "me" });
    calls[0]?.reject(new Error("down"));
    a.dispose();
    b.dispose();
    await settle();
    expect(_sharedQueryCount()).toBe(0);
    expect(b.error.value).toBeNull();
    expect(b.loading.value).toBe(false);
  });

  it("disposing all after a failure leaves no entry, and the next query fetches", async () => {
    const { getter, calls } = controllable<string>();
    const a = query(getter, { key: "me" });
    calls[0]?.reject(new Error("down"));
    await settle();
    expect(a.status.value).toBe("error");
    a.dispose();
    expect(_sharedQueryCount()).toBe(0);

    const later = query(getter, { key: "me" });
    expect(calls.length).toBe(2);
    expect(later.error.value).toBeNull();
    expect(later.loading.value).toBe(true);
  });

  it("a query made after the entry was dropped fetches fresh", async () => {
    const { getter, calls } = controllable<string>();
    const a = query(getter, { key: "me" });
    calls[0]?.resolve("ann");
    await settle();
    a.dispose();

    const later = query(getter, { key: "me" });
    expect(calls.length).toBe(2);
    expect(later.data.value).toBeNull();
    expect(later.loading.value).toBe(true);
  });

  it("once the first query goes, a re-run uses the next live query's getter", async () => {
    const first = controllable<string>();
    const second = controllable<string>();
    const a = query(first.getter, { key: "me" });
    const b = query(second.getter, { key: "me" });
    a.dispose();
    b.refetch();
    expect(first.calls.length).toBe(1);
    expect(second.calls.length).toBe(1);
  });

  it("different keys do not share", () => {
    const { getter, calls } = controllable<string>();
    query(getter, { key: "a" });
    query(getter, { key: "b" });
    expect(calls.length).toBe(2);
    expect(_sharedQueryCount()).toBe(2);
  });

  it("queries without a key never enter the shared map", () => {
    const { getter, calls } = controllable<string>();
    query(getter);
    query(getter);
    expect(calls.length).toBe(2);
    expect(_sharedQueryCount()).toBe(0);
  });

  it("two components on one key in branches share, and closing both drops the entry", async () => {
    const { getter, calls } = controllable<string>();
    const open = state(true);
    let a!: ReturnType<typeof query<string>>;
    let b!: ReturnType<typeof query<string>>;
    const container = document.createElement("div");
    container.appendChild(
      Show({
        when: open,
        children: () => {
          a = query(getter, { key: "me" });
          b = query(getter, { key: "me" });
          return h("p", null, "both");
        },
      }),
    );
    expect(calls.length).toBe(1);
    calls[0]?.resolve("ann");
    await settle();
    expect(b.data.value).toBe("ann");
    expect(a.data.value).toBe("ann");

    open.value = false;
    expect(_sharedQueryCount()).toBe(0);
  });

  it("1000 mount and unmount cycles leave the shared map empty", () => {
    const dep = state(0);
    const { getter, calls } = controllable<string>(dep);
    const open = state(false);
    const container = document.createElement("div");
    container.appendChild(
      Show({
        when: open,
        children: () => {
          query(getter, { key: "cycle" });
          query(getter, { key: "cycle" });
          return h("p", null, "on");
        },
      }),
    );
    for (let i = 0; i < 1000; i++) {
      open.value = true;
      open.value = false;
    }
    expect(_sharedQueryCount()).toBe(0);
    expect(_subscriberCount(dep)).toBe(0);
    // One request per mount, not one per query.
    expect(calls.length).toBe(1000);
    expect(calls.every((c) => c.signal.aborted)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Task 3: the off switch and the dev warning
// ---------------------------------------------------------------------------

describe("query(): share: false", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => {
    _resetSharedQueries();
    _setSSR(true);
  });

  it("a keyed query with share: false fetches on its own", () => {
    const { getter, calls } = controllable<string>();
    query(getter, { key: "draft", share: false });
    query(getter, { key: "draft", share: false });
    expect(calls.length).toBe(2);
    expect(_sharedQueryCount()).toBe(0);
  });

  it("share: false stays apart from a shared query on the same key", () => {
    const { getter, calls } = controllable<string>();
    const shared = query(getter, { key: "draft" });
    const own = query(getter, { key: "draft", share: false });
    expect(calls.length).toBe(2);
    own.mutate("mine");
    expect(shared.data.value).toBeNull();
    expect(_sharedQueryCount()).toBe(1);
  });

  it("share: false still names the hydration entry", () => {
    const q = query(controllable<string>().getter, { key: "draft", share: false });
    expect(q._ssrKey).toBe("draft");
  });
});

describe("query(): sharing a key across call sites warns in dev", () => {
  let warnings: string[] = [];
  const realWarn = console.warn;
  beforeEach(() => {
    _setSSR(false);
    warnings = [];
    console.warn = (...args: unknown[]): void => {
      warnings.push(args.map(String).join(" "));
    };
  });
  afterEach(() => {
    console.warn = realWarn;
    _resetSharedQueries();
    _setSSR(true);
  });

  it("different getters from different call sites: warns once, naming both sites", () => {
    query(async () => "a", { key: "me" });
    query(async () => "b", { key: "me" });
    expect(warnings.length).toBe(1);
    expect(warnings[0]).toContain('"me"');
    const sites = warnings[0]?.match(/query-shared\.test\.ts:\d+:\d+/g) ?? [];
    expect(sites.length).toBe(2);
    expect(sites[0]).not.toBe(sites[1]);
  });

  it("the same pair of call sites warns once however often it runs", () => {
    for (let i = 0; i < 3; i++) {
      const a = query(async () => "a", { key: "me" });
      const b = query(async () => "b", { key: "me" });
      a.dispose();
      b.dispose();
    }
    expect(warnings.length).toBe(1);
  });

  it("two copies of one component never warn", () => {
    const Card = (): void => {
      query(async () => "same", { key: "me" });
    };
    Card();
    Card();
    expect(warnings).toEqual([]);
  });

  it("the same getter source at two call sites does not warn", () => {
    query(async () => "same", { key: "me" });
    query(async () => "same", { key: "me" });
    expect(warnings).toEqual([]);
  });

  it("share: false and different keys never warn", () => {
    query(async () => "a", { key: "me" });
    query(async () => "b", { key: "me", share: false });
    query(async () => "c", { key: "you" });
    expect(warnings).toEqual([]);
  });

  it("production: no warning", () => {
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      query(async () => "a", { key: "me" });
      query(async () => "b", { key: "me" });
    } finally {
      process.env.NODE_ENV = previous;
    }
    expect(warnings).toEqual([]);
  });
});

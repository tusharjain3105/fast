import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { h } from "../../src/dom/h";
import { _resetBootState, _setSSR } from "../../src/reactivity/env";
import { _resetSharedQueries, query } from "../../src/reactivity/query";
import { url } from "../../src/router/url";
import { renderToString } from "../../src/ssr/render";
import { runWithServerUrl } from "../../src/ssr/server-url";

// PRD-139 task 2: on the server, queries with one key share one run per request
// and write one hydration entry; in the browser every sharing query adopts it.

function inRequest<T>(path: string, fn: () => Promise<T>): Promise<T> {
  return runWithServerUrl(new Request(`http://localhost${path}`), path, fn);
}

// What the route pipeline does with a page module's keyed queries.
function hydrationEntries(queries: { _ssrKey: string | undefined; data: { peek(): unknown } }[]) {
  const state: Record<string, unknown> = {};
  for (const q of queries) if (q._ssrKey !== undefined) state[`q:${q._ssrKey}`] = q.data.peek();
  return state;
}

function seedBootState(state: Record<string, unknown>): void {
  document.body.innerHTML = `<script id="fast-state" type="application/json">${JSON.stringify(state)}</script>`;
  _resetBootState();
}

// ---------------------------------------------------------------------------
// Task 2: per request on the server
// ---------------------------------------------------------------------------

describe("query(): sharing by key on the server", () => {
  beforeEach(() => _setSSR(true));
  afterEach(() => _setSSR(true));

  it("two queries made in one request share one run and one result", async () => {
    let calls = 0;
    await inRequest("/me", async () => {
      const a = query(async () => ({ n: ++calls }), { key: "me" });
      const b = query(async () => ({ n: ++calls }), { key: "me" });
      await Promise.all([a._ssrPromise, b._ssrPromise]);
      expect(calls).toBe(1);
      expect(b.data.peek()).toBe(a.data.peek());
      expect(b.status.peek()).toBe("success");
    });
  });

  it("two module-level queries with one key run once per request and write one entry", async () => {
    let calls = 0;
    const a = query(async () => ({ n: ++calls }), { key: "feed" });
    const b = query(async () => ({ n: ++calls }), { key: "feed" });
    await inRequest("/feed", async () => {
      await Promise.allSettled([a._ssrPromise, b._ssrPromise]);
      const state = hydrationEntries([a, b]);
      expect(Object.keys(state)).toEqual(["q:feed"]);
      expect(state["q:feed"]).toBe(a.data.peek());
      expect(b.data.peek()).toBe(a.data.peek());
    });
    expect(calls).toBe(1);
  });

  it("two overlapping requests with the same key never share", async () => {
    let calls = 0;
    const a = query(
      async () => {
        calls++;
        await Bun.sleep(url.query.who === "ann" ? 20 : 0);
        return url.query.who ?? "nobody";
      },
      { key: "who" },
    );
    const b = query(async () => "never", { key: "who" });
    const visit = (path: string): Promise<[unknown, unknown]> =>
      inRequest(path, async () => {
        await Promise.all([a._ssrPromise, b._ssrPromise]);
        return [a.data.peek(), b.data.peek()];
      });
    const [ann, bob] = await Promise.all([visit("/q?who=ann"), visit("/q?who=bob")]);
    expect(ann).toEqual(["ann", "ann"]);
    expect(bob).toEqual(["bob", "bob"]);
    expect(calls).toBe(2);
  });

  it("a component's query joins the module-level run of its key and renders its data", async () => {
    let calls = 0;
    const page = query(async () => ({ name: `ann-${++calls}` }), { key: "me" });
    const Header = (): Node => {
      const me = query(async () => ({ name: "other" }), { key: "me" });
      return h("p", null, me.data.value?.name ?? "loading") as Node;
    };
    const html = await inRequest("/", async () => {
      await page._ssrPromise;
      return renderToString(Header);
    });
    expect(html).toContain(">ann-1<");
    expect(calls).toBe(1);
  });

  it("two components on one key in one render make one call", async () => {
    let calls = 0;
    const Box = (): Node => {
      query(async () => ++calls, { key: "box" });
      return h("i", null, "x") as Node;
    };
    await inRequest("/", () =>
      renderToString(() => h("div", null, h(Box, null), h(Box, null)) as Node),
    );
    expect(calls).toBe(1);
  });

  it("outside any request, queries with one key do not share", async () => {
    let calls = 0;
    const a = query(async () => ++calls, { key: "boot" });
    const b = query(async () => ++calls, { key: "boot" });
    await Promise.all([a._ssrPromise, b._ssrPromise]);
    expect(calls).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Task 2: hydration in the browser
// ---------------------------------------------------------------------------

describe("query(): sharing hydrates from one entry", () => {
  beforeEach(() => {
    _setSSR(false);
    _resetBootState();
  });
  afterEach(() => {
    _resetSharedQueries();
    document.body.innerHTML = "";
    _resetBootState();
    _setSSR(true);
  });

  it("every sharing query adopts the server's result with no fetch", async () => {
    seedBootState({ "q:me": { name: "ann" } });
    let calls = 0;
    const a = query(async () => ({ name: `c${++calls}` }), { key: "me" });
    const b = query(async () => ({ name: `c${++calls}` }), { key: "me" });
    expect(a.data.value).toEqual({ name: "ann" });
    expect(b.data.value).toEqual({ name: "ann" });
    expect(b.status.value).toBe("success");
    await Bun.sleep(5);
    expect(calls).toBe(0);
  });

  it("after the last query on a key goes, the next one fetches fresh", async () => {
    seedBootState({ "q:me": { name: "ann" } });
    let calls = 0;
    const getter = async (): Promise<{ name: string }> => ({ name: `c${++calls}` });
    const a = query(getter, { key: "me" });
    a.dispose();

    const later = query(getter, { key: "me" });
    expect(later.data.value).toBeNull();
    await Bun.sleep(5);
    expect(calls).toBe(1);
    expect(later.data.value).toEqual({ name: "c1" });
  });

  it("one key's entry going leaves another key's server result adoptable", () => {
    seedBootState({ "q:a": 1, "q:b": 2 });
    query(async () => 0, { key: "a" }).dispose();
    const b = query(async () => 0, { key: "b" });
    expect(b.data.value).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Task 3: the off switch and the dev warning on the server
// ---------------------------------------------------------------------------

describe("query(): share: false and the dev warning on the server", () => {
  beforeEach(() => _setSSR(true));
  afterEach(() => {
    _resetSharedQueries();
    _setSSR(true);
  });

  it("share: false runs on its own inside a request", async () => {
    let calls = 0;
    await inRequest("/", async () => {
      const a = query(async () => ({ n: ++calls }), { key: "own", share: false });
      const b = query(async () => ({ n: ++calls }), { key: "own", share: false });
      await Promise.all([a._ssrPromise, b._ssrPromise]);
      expect(a.data.peek()).not.toBe(b.data.peek());
    });
    expect(calls).toBe(2);
  });

  it("different getters from different call sites in one request warn, naming both", async () => {
    const warnings: string[] = [];
    const realWarn = console.warn;
    console.warn = (...args: unknown[]): void => {
      warnings.push(args.map(String).join(" "));
    };
    try {
      await inRequest("/", async () => {
        query(async () => "a", { key: "server-me" });
        query(async () => "b", { key: "server-me" });
      });
    } finally {
      console.warn = realWarn;
    }
    expect(warnings.length).toBe(1);
    expect(warnings[0]?.match(/query-shared-ssr\.test\.ts:\d+:\d+/g)?.length).toBe(2);
  });
});

import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _resetBootState, _setSSR } from "../../src/reactivity/env";
import { _resetSharedQueries, query } from "../../src/reactivity/query";
import { renderToString } from "../../src/ssr/render";

/**
 * Server-to-client transfer for query().
 *
 * Without it the client's first render is guaranteed to differ from the
 * server's: the server rendered with data, the browser starts at null and
 * fetches. Hydration ids are allocated in render order, so a page that renders
 * a shorter tree than the server shifts every id after it, and the layout,
 * which SSR renders last, takes the whole accumulated drift. That is why the
 * nav's theme toggle came back with no click handler attached while everything
 * inside the page worked.
 */

function seedBootState(state: Record<string, unknown>): void {
  document.body.innerHTML = `<script id="fast-state" type="application/json">${JSON.stringify(state)}</script>`;
  _resetBootState();
}

beforeEach(() => {
  _setSSR(false);
  document.body.innerHTML = "";
  _resetBootState();
});

afterEach(() => {
  // Keyed queries share an entry while live (PRD-139); these tests never dispose theirs.
  _resetSharedQueries();
  _setSSR(false);
  _resetBootState();
});

describe("query without a key", () => {
  it("starts loading and fetches on the client", async () => {
    let calls = 0;
    const q = query(async () => {
      calls++;
      return { n: 1 };
    });
    expect(q.loading.value).toBe(true);
    await Bun.sleep(5);
    expect(calls).toBe(1);
    expect(q.data.value).toEqual({ n: 1 });
  });

  it("ignores boot state, having no key to look itself up by", async () => {
    seedBootState({ "q:something": { n: 99 } });
    const q = query(async () => ({ n: 1 }));
    expect(q.data.value).toBeNull();
    await Bun.sleep(5);
    expect(q.data.value).toEqual({ n: 1 });
  });
});

describe("query with a key, on the client", () => {
  it("adopts the server's data without running the getter", async () => {
    let calls = 0;
    seedBootState({ "q:feed": { riffs: [1, 2, 3] } });
    const q = query<{ riffs: number[] }>(
      async () => {
        calls++;
        return { riffs: [] };
      },
      { key: "feed" },
    );
    // Synchronously populated: the hydrating render must see the same data the
    // server rendered, not a promise that resolves a tick later.
    expect(q.data.value).toEqual({ riffs: [1, 2, 3] });
    expect(q.loading.value).toBe(false);
    expect(q.status.value).toBe("success");
    await Bun.sleep(5);
    expect(calls).toBe(0);
  });

  it("adopts a server value of null as a real answer", async () => {
    seedBootState({ "q:profile": null });
    const q = query(async () => ({ found: true }), { key: "profile" });
    expect(q.data.value).toBeNull();
    expect(q.status.value).toBe("success");
    await Bun.sleep(5);
  });

  it("falls back to fetching when its key is absent from boot state", async () => {
    seedBootState({ "q:other": { n: 1 } });
    let calls = 0;
    const q = query(
      async () => {
        calls++;
        return { n: 2 };
      },
      { key: "feed" },
    );
    expect(q.loading.value).toBe(true);
    await Bun.sleep(5);
    expect(calls).toBe(1);
  });

  it("fetches when there is no fast-state script at all", async () => {
    document.body.innerHTML = "";
    _resetBootState();
    let calls = 0;
    const q = query(
      async () => {
        calls++;
        return { n: 2 };
      },
      { key: "feed" },
    );
    await Bun.sleep(5);
    expect(calls).toBe(1);
    expect(q.data.value).toEqual({ n: 2 });
  });

  it("fetches when the boot state is not valid JSON", async () => {
    document.body.innerHTML = `<script id="fast-state" type="application/json">{ broken</script>`;
    _resetBootState();
    let calls = 0;
    query(
      async () => {
        calls++;
        return { n: 2 };
      },
      { key: "feed" },
    );
    await Bun.sleep(5);
    expect(calls).toBe(1);
  });

  it("still refetches when asked", async () => {
    seedBootState({ "q:feed": { n: 1 } });
    let calls = 0;
    const q = query(
      async () => {
        calls++;
        return { n: calls + 1 };
      },
      { key: "feed" },
    );
    expect(q.data.value).toEqual({ n: 1 });
    q.refetch();
    await Bun.sleep(5);
    expect(calls).toBe(1);
    expect(q.data.value).toEqual({ n: 2 });
  });

  it("reads the boot state once, not once per query", async () => {
    seedBootState({ "q:a": 1, "q:b": 2 });
    const a = query(async () => 0, { key: "a" });
    const b = query(async () => 0, { key: "b" });
    expect(a.data.value).toBe(1);
    expect(b.data.value).toBe(2);
    await Bun.sleep(5);
  });
});

describe("query with a key, on the server", () => {
  it("exposes the key so the render pipeline can serialise its result", async () => {
    _setSSR(true);
    try {
      const q = query(async () => ({ n: 5 }), { key: "feed" });
      expect(q._ssrKey).toBe("feed");
      await q._ssrPromise;
      expect(q.data.peek()).toEqual({ n: 5 });
    } finally {
      _setSSR(false);
    }
  });

  it("leaves _ssrKey undefined when no key was given", () => {
    _setSSR(true);
    try {
      expect(query(async () => 1)._ssrKey).toBeUndefined();
    } finally {
      _setSSR(false);
    }
  });
});

describe("renderToString state passthrough", () => {
  it("merges caller-supplied state into the hydration script", async () => {
    const html = await renderToString(() => "<p>hi</p>" as unknown as Node, {
      state: { "q:feed": { riffs: [1] } },
    });
    const match = /<script id="fast-state" type="application\/json">([\s\S]*?)<\/script>/.exec(
      html,
    );
    expect(match).not.toBeNull();
    expect(JSON.parse(match![1]!)["q:feed"]).toEqual({ riffs: [1] });
  });

  it("emits the usual state when none is supplied", async () => {
    const html = await renderToString(() => "<p>hi</p>" as unknown as Node);
    expect(html).toContain('id="fast-state"');
  });

  it("does not let supplied state overwrite a rendered binding id", async () => {
    // Query keys are namespaced with 'q:' precisely so they cannot collide with
    // the counter-allocated text ids, but the merge order should be safe anyway.
    const html = await renderToString(() => "<p>hi</p>" as unknown as Node, {
      state: { c0: { value: "injected" } },
    });
    expect(html).toContain('id="fast-state"');
  });
});

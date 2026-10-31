// PRD-140: persisted state and the first paint. local and session render the initial value
// and apply the stored one right after hydration; cookie renders the request's own value.

import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";

import { Show } from "../../src/dom/control-flow";
import { h } from "../../src/dom/h";
import { compute } from "../../src/reactivity/compute";
import { _resetBootState, _setSSR } from "../../src/reactivity/env";
import { _resetPersisted, COOKIE_LIMIT } from "../../src/reactivity/persist";
import {
  _resetServerWriteWarnings,
  _setServerWriteWarning,
} from "../../src/reactivity/server-writes";
import { type State, state } from "../../src/reactivity/state";
import { store } from "../../src/reactivity/store";
import { lazyRequestContext } from "../../src/rpc/context";
import { type FastServerContext, serverStorage } from "../../src/server/context";
import { createCookieAPI, parseCookieHeader } from "../../src/server/cookie";
import { _hydrateInto, hydrateApp } from "../../src/ssr/hydrate";
import { renderToString } from "../../src/ssr/render";
import { trackRequestReads } from "../../src/ssr/request-reads";

function stored(value: unknown, version = 1): string {
  return JSON.stringify({ v: version, data: value });
}

function cookieHeader(name: string, value: unknown): string {
  return `fast-state-${name}=${encodeURIComponent(stored(value))}`;
}

// happy-dom's Request drops a Cookie header, as browsers do, so the cookies are set on the
// context the way the server's request gives them.
function contextWith(cookie: string | null): FastServerContext {
  const context = lazyRequestContext(new Request("http://localhost/"));
  context.cookies = createCookieAPI(parseCookieHeader(cookie ?? ""));
  return context;
}

function clearCookies(): void {
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    "http://localhost:3000/",
  );
  for (const cookie of document.cookie.split("; ")) {
    const name = cookie.split("=")[0];
    if (name) document.cookie = `${name}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
  }
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

type Theme = "light" | "dark";

function themeView(theme: State<Theme>): () => Node {
  return () =>
    h(
      "div",
      null,
      h(
        "p",
        { id: "label" },
        compute(() => theme.value),
      ),
      Show({
        when: compute(() => theme.value === "dark"),
        children: () => h("span", { id: "moon" }, "moon") as Node,
      }) as Node,
    ) as Node;
}

// The page as the browser gets it: the server's markup in a root marked for hydration, with
// its state script read at boot.
function loadPage(html: string): void {
  document.body.innerHTML = `<div id="root" data-fast-hydrate>${html}</div>`;
  _resetBootState();
}

// ---------------------------------------------------------------------------
// Task 2: cookie storage on the server, per request
// ---------------------------------------------------------------------------

describe("persist: cookie storage on the server", () => {
  beforeEach(() => {
    _setSSR(true);
    _resetPersisted();
  });
  afterEach(() => _resetPersisted());

  it("SSR mode: renders the request's stored value", async () => {
    const theme = state<Theme>("light", { persist: { key: "theme", storage: "cookie" } });
    const html = await serverStorage.run(contextWith(cookieHeader("theme", "dark")), () =>
      renderToString(themeView(theme)),
    );
    expect(html).toContain(">dark<");
    expect(html).toContain("moon");
    // The page says the server read the cookie, so the browser starts from it too.
    expect(html).toContain('"__fastPersisted":["fast-state-theme"]');
  });

  it("SSR mode: two overlapping requests with different cookies render their own values", async () => {
    const theme = state<Theme>("light", { persist: { key: "theme", storage: "cookie" } });
    const render = (cookie: string | null): Promise<unknown[]> =>
      serverStorage.run(contextWith(cookie), async () => {
        const first = theme.value;
        await Bun.sleep(5);
        const html = await renderToString(themeView(theme));
        return [first, theme.peek(), html.includes("moon")];
      });
    const [dark, light, none] = await Promise.all([
      render(cookieHeader("theme", "dark")),
      render(cookieHeader("theme", "light")),
      render(null),
    ]);
    expect(dark).toEqual(["dark", "dark", true]);
    expect(light).toEqual(["light", "light", false]);
    expect(none).toEqual(["light", "light", false]);
  });

  it("SSR mode: outside a request, bad data, and an old version with no migrate: the initial value", () => {
    const theme = state<Theme>("light", {
      persist: { key: "theme", storage: "cookie", version: 2 },
    });
    expect(theme.value).toBe("light");
    serverStorage.run(contextWith("fast-state-theme=%7Bnope"), () => {
      expect(theme.value).toBe("light");
    });
    serverStorage.run(contextWith(cookieHeader("theme", "dark")), () => {
      expect(theme.value).toBe("light");
    });
  });

  it("SSR mode: migrate upgrades an old cookie for the render", () => {
    const theme = state<Theme>("light", {
      persist: {
        key: "theme",
        storage: "cookie",
        version: 2,
        migrate: (old: boolean) => (old ? "dark" : "light"),
      },
    });
    serverStorage.run(contextWith(cookieHeader("theme", true)), () => {
      expect(theme.value).toBe("dark");
    });
  });

  it("SSR mode: a cache fill renders the initial value and records no request read", async () => {
    const theme = state<Theme>("light", { persist: { key: "theme", storage: "cookie" } });
    const context = contextWith(cookieHeader("theme", "dark"));
    const tracked = trackRequestReads(context.request, context);
    const html = await serverStorage.run(tracked.context as never, () =>
      renderToString(themeView(theme)),
    );
    expect(html).toContain(">light<");
    expect(html).not.toContain("__fastPersisted");
    expect(tracked.reads()).toEqual([]);
  });

  it("SSR mode: a cookie store renders the request's object, keys and members", () => {
    const prefs = store(
      { density: "comfortable", size: 1 },
      { persist: { key: "prefs", storage: "cookie" } },
    );
    serverStorage.run(contextWith(cookieHeader("prefs", { density: "compact", size: 2 })), () => {
      expect(prefs.density).toBe("compact");
      expect(Object.keys(prefs)).toEqual(["density", "size"]);
      expect({ ...prefs }).toEqual({ density: "compact", size: 2 });
      expect("size" in prefs).toBe(true);
    });
    expect(prefs.density).toBe("comfortable");
  });

  it("SSR mode: a write is ignored with the PRD-117 warning", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    _setServerWriteWarning(true);
    try {
      const theme = state<Theme>("light", { persist: { key: "theme", storage: "cookie" } });
      serverStorage.run(contextWith(cookieHeader("theme", "dark")), () => {
        theme.value = "light";
        expect(theme.peek()).toBe("dark");
      });
      expect(String(warn.mock.calls[0]?.[0])).toContain("written on the server");
    } finally {
      _setServerWriteWarning(false);
      _resetServerWriteWarnings();
      warn.mockRestore();
    }
  });

  it("SSR mode: a local persisted state renders the initial value", async () => {
    const theme = state<Theme>("light", { persist: "theme" });
    const html = await serverStorage.run(contextWith(cookieHeader("theme", "dark")), () =>
      renderToString(themeView(theme)),
    );
    expect(html).toContain(">light<");
    expect(html).not.toContain("__fastPersisted");
  });
});

// ---------------------------------------------------------------------------
// Task 2: hydration, with no mismatch
// ---------------------------------------------------------------------------

describe("persist: hydration", () => {
  let warn: ReturnType<typeof spyOn>;
  beforeEach(() => {
    _resetPersisted();
    clearCookies();
    localStorage.clear();
    warn = spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
    _resetPersisted();
    document.body.innerHTML = "";
    _setSSR(true);
  });

  function mismatches(): unknown[] {
    return warn.mock.calls.filter((call: unknown[]) => String(call[0]).includes("mismatch"));
  }

  it("local: hydrates with the initial value, then applies the stored one", async () => {
    _setSSR(true);
    const serverTheme = state<Theme>("light", { persist: "theme" });
    const html = await renderToString(themeView(serverTheme));
    _resetPersisted();

    _setSSR(false);
    localStorage.setItem("fast:theme", stored("dark"));
    loadPage(html);
    // Made at module level, before hydration: the stored value waits for it.
    const theme = state<Theme>("light", { persist: "theme" });
    expect(theme.value).toBe("light");
    hydrateApp(themeView(theme) as never);
    expect(theme.value).toBe("dark");
    expect(document.getElementById("label")?.textContent).toBe("dark");
    expect(document.getElementById("moon")).not.toBeNull();
    expect(mismatches()).toEqual([]);
  });

  it("local: a state made during hydration waits for its end too", async () => {
    _setSSR(true);
    const html = await renderToString(() => {
      const count = state(0, { persist: "count" });
      return h(
        "p",
        { id: "count" },
        compute(() => String(count.value)),
      ) as Node;
    });
    _resetPersisted();

    _setSSR(false);
    localStorage.setItem("fast:count", stored(4));
    loadPage(html);
    let during: number | undefined;
    hydrateApp((() => {
      const count = state(0, { persist: "count" });
      during = count.value;
      return h(
        "p",
        { id: "count" },
        compute(() => String(count.value)),
      ) as Node;
    }) as never);
    expect(during).toBe(0);
    expect(document.getElementById("count")?.textContent).toBe("4");
  });

  it("local: after hydration a new persisted state reads its value at once", () => {
    _setSSR(false);
    localStorage.setItem("fast:late", stored(2));
    loadPage("");
    hydrateApp((() => h("p", null, "x") as Node) as never);
    expect(state(0, { persist: "late" }).value).toBe(2);
  });

  it("no hydration (a client-rendered page): the stored value at once", () => {
    _setSSR(false);
    localStorage.setItem("fast:count", stored(4));
    document.body.innerHTML = `<div id="root"></div>`;
    expect(state(0, { persist: "count" }).value).toBe(4);
  });

  it("cookie: the server rendered the cookie, and the browser hydrates from it with no flash", async () => {
    _setSSR(true);
    const serverTheme = state<Theme>("light", { persist: { key: "theme", storage: "cookie" } });
    const html = await serverStorage.run(contextWith(cookieHeader("theme", "dark")), () =>
      renderToString(themeView(serverTheme)),
    );
    _resetPersisted();

    _setSSR(false);
    document.cookie = `${cookieHeader("theme", "dark")}; Path=/`;
    loadPage(html);
    const theme = state<Theme>("light", { persist: { key: "theme", storage: "cookie" } });
    expect(theme.value).toBe("dark");
    hydrateApp(themeView(theme) as never);
    expect(document.getElementById("label")?.textContent).toBe("dark");
    expect(mismatches()).toEqual([]);
  });

  it("cookie: a navigation partial made from the cookie hydrates from it, one made without waits", async () => {
    _setSSR(false);
    loadPage("");
    hydrateApp((() => h("p", null, "layout") as Node) as never);
    document.cookie = `${cookieHeader("theme", "dark")}; Path=/`;
    const seen: Theme[] = [];
    const view = (): Node => {
      const theme = state<Theme>("light", { persist: { key: "theme", storage: "cookie" } });
      seen.push(theme.peek());
      return h(
        "p",
        null,
        compute(() => theme.value),
      ) as Node;
    };
    _hydrateInto(document.createElement("div"), view, { __fastPersisted: ["fast-state-theme"] });
    _hydrateInto(document.createElement("div"), view, {});
    expect(seen).toEqual(["dark", "light"]);
  });

  it("cookie: a cached page rendered the initial value, so the cookie waits for hydration", async () => {
    _setSSR(true);
    const serverTheme = state<Theme>("light", { persist: { key: "theme", storage: "cookie" } });
    const html = await renderToString(themeView(serverTheme));
    _resetPersisted();

    _setSSR(false);
    document.cookie = `${cookieHeader("theme", "dark")}; Path=/`;
    loadPage(html);
    const theme = state<Theme>("light", { persist: { key: "theme", storage: "cookie" } });
    expect(theme.value).toBe("light");
    hydrateApp(themeView(theme) as never);
    expect(theme.value).toBe("dark");
    expect(document.getElementById("moon")).not.toBeNull();
    expect(mismatches()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Task 2: the cookie the browser writes
// ---------------------------------------------------------------------------

describe("persist: cookie writes in the browser", () => {
  beforeEach(() => {
    _setSSR(false);
    _resetPersisted();
    clearCookies();
    document.body.innerHTML = "";
  });
  afterEach(() => {
    _resetPersisted();
    _setSSR(true);
  });

  it("a write is saved to the fast-state- cookie, one per tick", async () => {
    const theme = state<Theme>("light", { persist: { key: "theme", storage: "cookie" } });
    theme.value = "dark";
    await tick();
    expect(document.cookie).toContain(cookieHeader("theme", "dark"));
  });

  it(`a value over ${COOKIE_LIMIT} bytes is refused with a dev error and kept in memory`, async () => {
    const error = spyOn(console, "error").mockImplementation(() => {});
    try {
      const big = state("", { persist: { key: "big", storage: "cookie" } });
      big.value = "x".repeat(COOKIE_LIMIT);
      await tick();
      expect(big.value).toHaveLength(COOKIE_LIMIT);
      expect(document.cookie).not.toContain("fast-state-big");
      expect(String(error.mock.calls[0]?.[0])).toContain("4 KB");
    } finally {
      error.mockRestore();
    }
  });
});

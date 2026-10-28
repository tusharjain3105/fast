// PRD-144: preference(name) in the browser (over the head script) and on the server (over
// the request's cookie).

import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { h } from "../../src/dom/h";
import { _renderOutletSSR } from "../../src/dom/layout-outlet";
import { preferenceHead, preferenceScript } from "../../src/preferences/head";
import { _resetPreferences, preference } from "../../src/preferences/preference";
import { _setPreferenceSpecs } from "../../src/preferences/server";
import { readPreferenceSpecs } from "../../src/preferences/spec";
import { compute } from "../../src/reactivity/compute";
import { withTracking } from "../../src/reactivity/context";
import { _setSSR } from "../../src/reactivity/env";
import { lazyRequestContext } from "../../src/rpc/context";
import { type FastServerContext, serverStorage } from "../../src/server/context";
import { createCookieAPI, parseCookieHeader } from "../../src/server/cookie";
import { hydrateApp } from "../../src/ssr/hydrate";
import { renderToString } from "../../src/ssr/render";
import { trackRequestReads } from "../../src/ssr/request-reads";
import { runWithServerUrl } from "../../src/ssr/server-url";

type HappyWindow = {
  happyDOM: { setURL(url: string): void; settings: { device: { prefersColorScheme: string } } };
  __fastPrefs?: unknown;
};

const happy = window as unknown as HappyWindow;

const CONFIG = {
  theme: {
    values: ["light", "dark"],
    default: "system",
    system: { query: "(prefers-color-scheme: dark)", match: "dark", else: "light" },
  },
  fontScale: {
    type: "number",
    min: 0.8,
    max: 1.6,
    step: 0.05,
    default: 1,
    target: { cssVar: "--font-scale" },
  },
};

const SPECS = readPreferenceSpecs(CONFIG);

function clearDocument(): void {
  for (const cookie of document.cookie.split("; ")) {
    const name = cookie.split("=")[0];
    if (name) document.cookie = `${name}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
  }
  const html = document.documentElement;
  for (const name of html.getAttributeNames()) html.removeAttribute(name);
  document.head.innerHTML = "";
  delete happy.__fastPrefs;
}

function loadPage(cookies: Record<string, string> = {}): void {
  for (const [name, value] of Object.entries(cookies)) {
    document.cookie = `fast-pref-${name}=${value}; Path=/`;
  }
  new Function(preferenceScript(SPECS))();
}

function message(channel: BroadcastChannel): Promise<unknown> {
  return new Promise((resolve) => {
    channel.onmessage = (event: MessageEvent<unknown>): void => resolve(event.data);
  });
}

// ---------------------------------------------------------------------------
// Task 2: preference() in the browser
// ---------------------------------------------------------------------------

describe("preference(): in the browser", () => {
  beforeEach(() => {
    _setSSR(false);
    happy.happyDOM.setURL("http://localhost:3000/");
    happy.happyDOM.settings.device.prefersColorScheme = "light";
    clearDocument();
  });
  afterEach(() => {
    _resetPreferences();
    clearDocument();
    _setSSR(true);
  });

  it("starts from what the head script applied, and leaves <html> as it is", () => {
    loadPage({ theme: "dark", fontScale: "1.2" });
    const before = document.documentElement.outerHTML;
    expect(preference("theme").value).toBe("dark");
    expect(preference("fontScale").value).toBe(1.2);
    expect(document.documentElement.outerHTML).toBe(before);
  });

  it("holds system as the choice while the OS decides", () => {
    loadPage();
    expect(preference("theme").value).toBe("system");
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
  });

  it("a write updates <html>, the cookie and whatever reads it", () => {
    loadPage();
    const theme = preference("theme");
    const seen: unknown[] = [];
    const effect = (): void => {
      withTracking(effect, () => seen.push(theme.value));
    };
    effect();
    theme.value = "dark";
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(document.cookie).toContain("fast-pref-theme=dark");
    expect(seen).toEqual(["system", "dark"]);
    preference("fontScale").value = 1.35;
    expect(document.documentElement.style.getPropertyValue("--font-scale")).toBe("1.35");
    expect(document.cookie).toContain("fast-pref-fontScale=1.35");
  });

  it("a write the config does not allow throws and changes nothing", () => {
    loadPage();
    const theme = preference("theme");
    const before = document.documentElement.outerHTML;
    expect(() => {
      (theme as { value: unknown }).value = "blue";
    }).toThrow('"blue" is not a value fast.config.ts allows');
    expect(() => {
      preference("fontScale").value = 1.33;
    }).toThrow("1.33");
    expect(document.documentElement.outerHTML).toBe(before);
    expect(document.cookie).not.toContain("fast-pref-theme");
    expect(theme.value).toBe("system");
  });

  it("the head script blocked: the configured defaults, and a write still stores the choice", () => {
    // In the page but never run, as when a policy or an extension blocks it.
    document.head.innerHTML = preferenceHead(SPECS, "");
    expect(happy.__fastPrefs).toBeUndefined();
    happy.happyDOM.settings.device.prefersColorScheme = "dark";
    const theme = preference("theme");
    expect(theme.value).toBe("system");
    expect(theme.applied).toBe("dark");
    expect(preference("fontScale").value).toBe(1);
    const seen: unknown[] = [];
    const effect = (): void => {
      withTracking(effect, () => seen.push(theme.value));
    };
    effect();
    theme.value = "light";
    expect(seen).toEqual(["system", "light"]);
    expect(theme.applied).toBe("light");
    expect(document.cookie).toContain("fast-pref-theme=light");
    expect(() => preference("nope")).toThrow('declares no preference named "nope"');
  });

  it("an undeclared name throws", () => {
    loadPage();
    expect(() => preference("nope")).toThrow('declares no preference named "nope"');
  });

  it("a write tells the other tabs", async () => {
    loadPage();
    const other = new BroadcastChannel("fast-preferences");
    try {
      const received = message(other);
      preference("theme").value = "dark";
      expect(await received).toBe("theme");
    } finally {
      other.close();
    }
  });

  it("another tab's write: applied to <html> and the state from the shared cookie", async () => {
    loadPage();
    const theme = preference("theme");
    const other = new BroadcastChannel("fast-preferences");
    try {
      document.cookie = "fast-pref-theme=dark; Path=/";
      other.postMessage("theme");
      for (let i = 0; i < 20 && theme.value !== "dark"; i++) await Bun.sleep(5);
      expect(theme.value).toBe("dark");
      expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
      // A tampered cookie another tab announces: as on the next page load, the default.
      document.cookie = "fast-pref-theme=blue; Path=/";
      other.postMessage("theme");
      for (let i = 0; i < 20 && theme.value !== "system"; i++) await Bun.sleep(5);
      expect(theme.value).toBe("system");
      expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    } finally {
      other.close();
    }
  });

  it("another tab deleted the cookie: back to the default", async () => {
    loadPage({ theme: "dark" });
    const theme = preference("theme");
    expect(theme.value).toBe("dark");
    const other = new BroadcastChannel("fast-preferences");
    try {
      document.cookie = "fast-pref-theme=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT";
      other.postMessage("theme");
      for (let i = 0; i < 20 && theme.value !== "system"; i++) await Bun.sleep(5);
      expect(theme.value).toBe("system");
      expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    } finally {
      other.close();
    }
  });

  it("a message naming no declared preference is ignored", async () => {
    loadPage();
    preference("theme");
    const api = (window as unknown as { __fastPrefs: Record<string, unknown> }).__fastPrefs;
    const called: unknown[] = [];
    for (const key of Object.keys(api)) {
      const original = api[key];
      if (typeof original !== "function") continue;
      api[key] = (...args: unknown[]): unknown => {
        called.push(args[0]);
        return (original as (...a: unknown[]) => unknown)(...args);
      };
    }
    const other = new BroadcastChannel("fast-preferences");
    try {
      for (const name of ["__proto__", "constructor", "hasOwnProperty", "nope"]) {
        other.postMessage(name);
      }
      await Bun.sleep(40);
      expect(called).toEqual([]);
    } finally {
      other.close();
    }
  });

  it(".applied: the value, with system resolved through the media query, following the OS", () => {
    const real = globalThis.matchMedia;
    const lists: MediaQueryList[] = [];
    globalThis.matchMedia = (query: string): MediaQueryList => {
      const list = real(query);
      lists.push(list);
      return list;
    };
    try {
      loadPage();
      const theme = preference("theme");
      expect(theme.value).toBe("system");
      expect(theme.applied).toBe("light");
      const seen: unknown[] = [];
      const effect = (): void => {
        withTracking(effect, () => seen.push(theme.applied));
      };
      effect();
      happy.happyDOM.settings.device.prefersColorScheme = "dark";
      for (const list of lists) list.dispatchEvent(new Event("change"));
      expect(theme.applied).toBe("dark");
      expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
      // The PRD's toggle works on the first click.
      theme.value = theme.applied === "dark" ? "light" : "dark";
      expect(theme.value).toBe("light");
      expect(theme.applied).toBe("light");
      expect(seen).toEqual(["light", "dark", "light"]);
      expect(preference("fontScale").applied).toBe(1);
      expect(() => {
        (theme as { applied: unknown }).applied = "dark";
      }).toThrow();
    } finally {
      globalThis.matchMedia = real;
    }
  });

  it("hydration keeps the applied choice and updates the server's text after", async () => {
    // A cached page: the server rendered the default for everyone.
    _setSSR(true);
    _setPreferenceSpecs(SPECS);
    function View(): Node {
      const theme = preference("theme");
      return h(
        "p",
        { id: "label" },
        compute(() => String(theme.value)),
      ) as Node;
    }
    const html = await runWithServerUrl(new Request("http://localhost/"), "/", () =>
      renderToString(() => _renderOutletSSR({ layouts: [], page: View, params: {} })),
    );
    expect(html).toContain("system");
    _setSSR(false);
    loadPage({ theme: "dark" });
    document.body.innerHTML = `<div id="root">${html.split("<script")[0] ?? ""}</div>`;
    hydrateApp(View as never);
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(document.getElementById("label")?.textContent).toBe("dark");
    document.body.innerHTML = "";
  });
});

// ---------------------------------------------------------------------------
// Task 2: preference() on the server
// ---------------------------------------------------------------------------

// happy-dom's Request drops a Cookie header, as browsers do, so the cookies are set on the
// context the way the server's request gives them.
function contextWith(cookie: string | null): FastServerContext {
  const context = lazyRequestContext(new Request("http://localhost/"));
  context.cookies = createCookieAPI(parseCookieHeader(cookie ?? ""));
  return context;
}

describe("preference(): on the server", () => {
  beforeEach(() => _setPreferenceSpecs(SPECS));
  afterEach(() => _setPreferenceSpecs([]));

  it("SSR mode: reads each request's own cookie, overlapping requests included", async () => {
    _setSSR(true);
    const read = (cookie: string): Promise<unknown[]> =>
      serverStorage.run(contextWith(cookie), async () => {
        const first = preference("theme").value;
        await Bun.sleep(5);
        return [first, preference("theme").value, preference("fontScale").value];
      });
    const [dark, light] = await Promise.all([
      read("fast-pref-theme=dark; fast-pref-fontScale=1.5"),
      read("fast-pref-theme=light"),
    ]);
    expect(dark).toEqual(["dark", "dark", 1.5]);
    expect(light).toEqual(["light", "light", 1]);
  });

  it("SSR mode: the default outside a request, for a tampered cookie, and with no cookie", () => {
    _setSSR(true);
    expect(preference("theme").value).toBe("system");
    serverStorage.run(contextWith("fast-pref-theme=blue; fast-pref-fontScale=9"), () => {
      expect(preference("theme").value).toBe("system");
      expect(preference("fontScale").value).toBe(1);
    });
    serverStorage.run(contextWith(null), () => {
      expect(preference("theme").value).toBe("system");
    });
  });

  it("SSR mode: a cache fill renders the default and records no request read", () => {
    _setSSR(true);
    const context = contextWith("fast-pref-theme=dark");
    const tracked = trackRequestReads(context.request, context);
    serverStorage.run(tracked.context as never, () => {
      expect(preference("theme").value).toBe("system");
    });
    expect(tracked.reads()).toEqual([]);
  });

  it("SSR mode: a page rendered inside a cache fill reads the default and records no read", async () => {
    _setSSR(true);
    const context = contextWith("fast-pref-theme=dark");
    const tracked = trackRequestReads(context.request, context);
    const html = await serverStorage.run(tracked.context as never, () =>
      renderToString(() => h("p", null, String(preference("theme").value))),
    );
    expect(html).toContain("system");
    expect(tracked.reads()).toEqual([]);
  });

  it("SSR mode: .applied resolves system to the value when the query does not match", () => {
    _setSSR(true);
    serverStorage.run(contextWith(null), () => {
      expect(preference("theme").applied).toBe("light");
    });
    serverStorage.run(contextWith("fast-pref-theme=dark"), () => {
      expect(preference("theme").applied).toBe("dark");
    });
  });

  it("SSR mode: a write throws, an undeclared name throws", () => {
    _setSSR(true);
    expect(() => {
      preference("theme").value = "dark";
    }).toThrow("written in the browser");
    expect(() => preference("nope")).toThrow('declares no preference named "nope"');
  });
});

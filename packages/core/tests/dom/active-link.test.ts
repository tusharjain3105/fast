// PRD-133: data-* attributes are always the app's, and active links get aria-current
// and an optional activeClass, on the server, while hydrating and on navigation.

import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { setAriaCurrent } from "../../src/dom/active-link";
import { h } from "../../src/dom/h";
import "../../src/dom/layout-outlet";
import { compute } from "../../src/reactivity/compute";
import { _setSSR } from "../../src/reactivity/env";
import { state } from "../../src/reactivity/state";
import { _routes } from "../../src/router/routes";
import { _reinitUrlStore, navigate, url } from "../../src/router/url";
import { hydrateApp } from "../../src/ssr/hydrate";
import { renderToString } from "../../src/ssr/render";
import { runWithServerUrl } from "../../src/ssr/server-url";

async function go(path: string): Promise<void> {
  navigate(`http://localhost${path}`);
  await Promise.resolve();
  await Promise.resolve();
}

async function serverRender(path: string, view: () => Node): Promise<string> {
  _setSSR(true);
  const html = await runWithServerUrl(new Request(`http://localhost${path}`), path, () =>
    renderToString(view),
  );
  return html.split("<script")[0] ?? "";
}

// The user's pattern from apps/sample, built as the compiler builds it: every
// non-literal attribute is a compute.
function Nav(): Node {
  return h(
    "nav",
    null,
    h(
      "a",
      {
        href: "/x",
        class: "text-sm data-[active=true]:underline",
        "data-active": compute(() => String(url.pathname === "/x")),
      },
      "x",
    ) as Node,
    h(
      "a",
      { href: "/y", "data-testid": "bool", "data-active": compute(() => url.pathname === "/y") },
      "y",
    ) as Node,
    h("a", { href: "/x?q=1#top", "data-testid": "query" }, "x with query") as Node,
    h("a", { href: "/y", activeClass: "on", class: "base" }, "y active class") as Node,
    h("a", { href: "https://example.com/x", "data-testid": "external" }, "ext") as Node,
  ) as Node;
}

beforeEach(() => {
  globalThis.location.href = "http://localhost/";
  _routes.length = 0;
  _reinitUrlStore();
  setAriaCurrent(true);
});

afterEach(() => {
  _setSSR(true);
  setAriaCurrent(true);
  document.body.innerHTML = "";
});

// ---------------------------------------------------------------------------
// Task 1: data-* attributes are never reserved
// ---------------------------------------------------------------------------

describe("h(): data-* attributes", () => {
  const props = {
    "data-active": true,
    "data-off": false,
    "data-n": 3,
    "data-s": "a b",
    "data-null": null,
    "data-undef": undefined,
  };

  it("SSR mode: booleans and numbers render as text, null and undefined are left out", async () => {
    const html = await serverRender("/", () => h("a", { href: "/elsewhere", ...props }) as Node);
    expect(html).toContain('data-active="true" data-off="false" data-n="3" data-s="a b"');
    expect(html).not.toContain("data-null");
    expect(html).not.toContain("data-undef");
  });

  describe("client", () => {
    beforeEach(() => _setSSR(false));
    afterEach(() => _setSSR(true));

    it("renders the same attributes on any element, an <a> included", () => {
      for (const tag of ["a", "div"]) {
        const el = h(tag, { href: "/elsewhere", ...props }) as Element;
        expect(el.getAttribute("data-active")).toBe("true");
        expect(el.getAttribute("data-off")).toBe("false");
        expect(el.getAttribute("data-n")).toBe("3");
        expect(el.hasAttribute("data-null")).toBe(false);
        expect(el.hasAttribute("data-undef")).toBe(false);
      }
    });

    it("a reactive data-active updates on navigation and leaves the class alone", async () => {
      const nav = Nav() as Element;
      document.body.appendChild(nav);
      const [x, y] = Array.from(nav.querySelectorAll("a"));
      expect(x?.getAttribute("data-active")).toBe("false");
      expect(x?.getAttribute("class")).toBe("text-sm data-[active=true]:underline");
      await go("/x");
      expect(x?.getAttribute("data-active")).toBe("true");
      expect(y?.getAttribute("data-active")).toBe("false");
      expect(x?.getAttribute("class")).toBe("text-sm data-[active=true]:underline");
      await go("/y");
      expect(x?.getAttribute("data-active")).toBe("false");
      expect(y?.getAttribute("data-active")).toBe("true");
    });

    it("an old data-active class name: a plain attribute, and one dev hint", () => {
      const warnings: string[] = [];
      const original = console.warn;
      console.warn = (message: unknown) => warnings.push(String(message));
      try {
        const a = h("a", { href: "/x", "data-active": "active" }) as Element;
        h("a", { href: "/y", "data-active": "current" });
        expect(a.getAttribute("data-active")).toBe("active");
        expect(a.getAttribute("class")).toBeNull();
      } finally {
        console.warn = original;
      }
      const hints = warnings.filter((w) => w.includes("activeClass"));
      expect(hints.length).toBeLessThanOrEqual(1);
    });
  });
});

// ---------------------------------------------------------------------------
// Task 2: aria-current and activeClass
// ---------------------------------------------------------------------------

describe("h(): active links", () => {
  it("SSR mode: the link to the current page has aria-current, query and hash ignored", async () => {
    const html = await serverRender("/x", Nav);
    const tags = html.match(/<a [^>]*>/g) ?? [];
    expect(tags[0]).toContain('aria-current="page"');
    expect(tags[1]).not.toContain("aria-current");
    expect(tags[2]).toContain('aria-current="page"');
    expect(tags[3]).not.toContain("aria-current");
    expect(tags[3]).toContain('class="base"');
    expect(tags[4]).not.toContain("aria-current");
    expect(html).not.toContain("activeClass");
    expect(html).not.toContain("activeclass");
  });

  it("SSR mode: activeClass joins the class list of the active link", async () => {
    const html = await serverRender("/y", Nav);
    expect(html).toContain('class="base on"');
  });

  it("SSR mode: an aria-current the link sets wins, and the config switch turns marking off", async () => {
    const own = await serverRender(
      "/x",
      () => h("a", { href: "/x", "aria-current": false }) as Node,
    );
    expect(own).toContain('aria-current="false"');
    setAriaCurrent(false);
    const off = await serverRender("/x", () => h("a", { href: "/x" }) as Node);
    expect(off).not.toContain("aria-current");
  });

  describe("client", () => {
    beforeEach(() => _setSSR(false));
    afterEach(() => _setSSR(true));

    it("aria-current follows navigation; external links are never marked", async () => {
      const nav = Nav() as Element;
      document.body.appendChild(nav);
      const links = Array.from(nav.querySelectorAll("a"));
      await go("/x");
      expect(links.map((a) => a.getAttribute("aria-current"))).toEqual([
        "page",
        null,
        "page",
        null,
        null,
      ]);
      await go("/y");
      expect(links.map((a) => a.getAttribute("aria-current"))).toEqual([
        null,
        "page",
        null,
        "page",
        null,
      ]);
    });

    it("activeClass adds and removes only its class, beside class and a reactive className", async () => {
      const tone = state("dark");
      const a = h(
        "a",
        { href: "/y", class: "base", className: compute(() => tone.value), activeClass: "on" },
        "y",
      ) as Element;
      document.body.appendChild(a);
      expect(a.getAttribute("class")).toBe("base dark");
      expect(a.hasAttribute("activeClass")).toBe(false);
      await go("/y");
      expect(a.getAttribute("class")).toBe("base dark on");
      tone.value = "light";
      await Promise.resolve();
      expect(a.getAttribute("class")).toBe("base light on");
      await go("/x");
      expect(a.getAttribute("class")).toBe("base light");
    });

    it("an aria-current the link sets wins; setAriaCurrent(false) turns marking off", async () => {
      await go("/x");
      const own = h("a", { href: "/x", "aria-current": "step" }) as Element;
      expect(own.getAttribute("aria-current")).toBe("step");
      setAriaCurrent(false);
      const off = h("a", { href: "/x" }) as Element;
      expect(off.hasAttribute("aria-current")).toBe(false);
      const withClass = h("a", { href: "/x", activeClass: "on" }) as Element;
      expect(withClass.getAttribute("class")).toBe("on");
    });
  });

  it("hydration adopts the server's marks and keeps them following navigation", async () => {
    const html = await serverRender("/x", Nav);
    _setSSR(false);
    globalThis.location.href = "http://localhost/x";
    _reinitUrlStore();
    document.body.innerHTML = `<div id="root">${html}</div>`;
    hydrateApp(Nav as never);
    const links = Array.from(document.querySelectorAll("a"));
    expect(links[0]?.getAttribute("aria-current")).toBe("page");
    expect(links[0]?.getAttribute("data-active")).toBe("true");
    await go("/y");
    expect(links[0]?.hasAttribute("aria-current")).toBe(false);
    expect(links[0]?.getAttribute("data-active")).toBe("false");
    expect(links[0]?.getAttribute("class")).toBe("text-sm data-[active=true]:underline");
    expect(links[1]?.getAttribute("aria-current")).toBe("page");
    expect(links[1]?.getAttribute("data-active")).toBe("true");
    expect(links[3]?.getAttribute("class")).toBe("base on");
  });
});

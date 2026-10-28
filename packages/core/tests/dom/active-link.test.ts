// PRD-133: data-* attributes are always the app's, and active links get aria-current
// and an optional activeClass, on the server, while hydrating and on navigation.

import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import {
  _resetActiveLinkUpdater,
  markActiveLinksHtml,
  setAriaCurrent,
} from "../../src/dom/active-link";
import { h } from "../../src/dom/h";
import { _renderOutletSSR } from "../../src/dom/layout-outlet";
import { _readImported, compute } from "../../src/reactivity/compute";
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
    renderToString(() => _renderOutletSSR({ layouts: [], page: view, params: {} })),
  );
  return (html.split("<script")[0] ?? "").replace(/<!--outlet-0-(start|end)-->/g, "");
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
  _resetActiveLinkUpdater();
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

  it("SSR mode: plain links carry no hydration marker and no per-link work", async () => {
    const html = await serverRender(
      "/x",
      () =>
        h(
          "nav",
          null,
          h("a", { href: "/x", class: "a" }, "x"),
          h("a", { href: "/y" }, "y"),
        ) as Node,
    );
    expect(html).toBe(
      '<nav><a href="/x" class="a" aria-current="page">x</a><a href="/y">y</a></nav>',
    );
  });

  it("SSR mode: a trailing slash on either side still matches; the path alone counts", () => {
    const links =
      '<a href="/x">a</a><a href="/x/">b</a><a href="/x?q=1#h">c</a><a href="/xy">d</a>';
    const marked =
      '<a href="/x" aria-current="page">a</a><a href="/x/" aria-current="page">b</a>' +
      '<a href="/x?q=1#h" aria-current="page">c</a><a href="/xy">d</a>';
    expect(markActiveLinksHtml(links, "/x")).toBe(marked);
    expect(markActiveLinksHtml(links, "/x/")).toBe(marked);
    expect(
      markActiveLinksHtml('<link href="/x"><a class="z" href="/x" aria-current="step">', "/x"),
    ).toBe('<link href="/x"><a class="z" href="/x" aria-current="step">');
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

    it("marks a link a client render adds later, relative and target=_blank links too", async () => {
      await go("/dir/y");
      const later = h("a", { href: "/dir/y" }) as Element;
      const relative = h("a", { href: "y" }) as Element;
      const blank = h("a", { href: "/dir/y", target: "_blank" }) as Element;
      const hash = h("a", { href: "#top" }) as Element;
      const external = h("a", { href: "https://example.com/dir/y" }) as Element;
      for (const a of [later, relative, blank, hash, external]) document.body.appendChild(a);
      expect(later.getAttribute("aria-current")).toBe("page");
      expect(relative.getAttribute("aria-current")).toBe("page");
      expect(blank.getAttribute("aria-current")).toBe("page");
      expect(hash.hasAttribute("aria-current")).toBe(false);
      expect(external.hasAttribute("aria-current")).toBe(false);
      await go("/dir/z");
      expect(later.hasAttribute("aria-current")).toBe(false);
      expect(relative.hasAttribute("aria-current")).toBe(false);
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
    _resetActiveLinkUpdater();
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

  it("hydration: a url-derived attribute is reactive on both sides, so later elements stay aligned", async () => {
    // As the compiler emits data-active={String(url.pathname === "/x")}.
    const View = (): Node => {
      const count = state(0);
      return h(
        "div",
        null,
        h("a", { href: "/x", "data-active": _readImported(() => String(url.pathname === "/x")) }),
        h(
          "button",
          { onClick: () => count.value++ },
          compute(() => String(count.value)),
        ),
      ) as Node;
    };
    const html = await serverRender("/x", View);
    expect(html).toContain(
      '<a href="/x" data-active="true" data-fast-ev="e0" aria-current="page">',
    );
    _setSSR(false);
    globalThis.location.href = "http://localhost/x";
    _reinitUrlStore();
    _resetActiveLinkUpdater();
    document.body.innerHTML = `<div id="root">${html}</div>`;
    hydrateApp(View as never);
    document.querySelector("button")?.click();
    await Promise.resolve();
    expect(document.querySelector("button")?.textContent).toBe("1");
    await go("/y");
    expect(document.querySelector("a")?.getAttribute("data-active")).toBe("false");
  });

  it("hydration leaves an aria-current the server page authored alone", async () => {
    const Own = (): Node =>
      h("nav", null, h("a", { href: "/x", "aria-current": "step" }, "x")) as Node;
    const html = await serverRender("/y", Own);
    _setSSR(false);
    globalThis.location.href = "http://localhost/y";
    _reinitUrlStore();
    _resetActiveLinkUpdater();
    document.body.innerHTML = `<div id="root">${html}</div>`;
    hydrateApp(Own as never);
    await go("/x");
    await go("/y");
    expect(document.querySelector("a")?.getAttribute("aria-current")).toBe("step");
  });
});

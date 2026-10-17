import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";

import { compute, conditional, h, Match, Show, state, Switch } from "@fast/core";

import { _setSSR, isSSR } from "../../src/reactivity/env";
import { hydrateApp } from "../../src/ssr/hydrate";
import { renderToString } from "../../src/ssr/render";

// What the browser does when the server rendered a different value than the
// browser computes. With constant server state (PRD-117) that takes something
// that differs by environment: Date, Math.random, a check for `window`.

async function ssrThenHydrate(factory: () => Node): Promise<void> {
  _setSSR(true);
  const html = await renderToString(factory);
  _setSSR(false);
  document.body.innerHTML = `<div id="root">${html}</div>`;
  hydrateApp(factory as never);
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function byTestId(id: string): Element | null {
  return document.querySelector(`[data-testid="${id}"]`);
}

// The server thinks "login", the browser thinks "signup".
function Layout(): Node {
  const mode = compute(() => (isSSR ? "login" : "signup"));
  return h(
    "div",
    null,
    h(
      "h1",
      { "data-testid": "heading" },
      compute(() => (mode.value === "login" ? "Log in" : "Sign up")),
    ),
    Show({
      when: compute(() => mode.value === "login"),
      children: () => h("p", { "data-testid": "login-only" }, "Forgot password?") as Node,
    }) as Node,
  ) as Node;
}

let warn: ReturnType<typeof spyOn>;

function warnings(): string[] {
  return warn.mock.calls.map((call: unknown[]) => call.map(String).join(" "));
}

describe("hydrate() — server and browser disagree", () => {
  beforeEach(() => {
    _setSSR(false);
    warn = spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
    _setSSR(true);
    document.body.innerHTML = "";
  });

  it("a text binding shows the server's value, then the browser's after hydration", async () => {
    _setSSR(true);
    const html = await renderToString(Layout);
    expect(html).toContain("Log in");
    await ssrThenHydrate(Layout);
    await flush();
    expect(byTestId("heading")?.textContent).toBe("Sign up");
  });

  it("a <Show> branch the browser would not render is removed after hydration", async () => {
    await ssrThenHydrate(Layout);
    await flush();
    expect(byTestId("login-only")).toBeNull();
  });

  it("a <Show> branch the server did not render is added after hydration, live", async () => {
    const open = state(false);
    function Page(): Node {
      const visible = compute(() => !isSSR);
      return h(
        "div",
        null,
        Show({
          when: visible,
          children: () =>
            h(
              "p",
              { "data-testid": "browser-only" },
              compute(() => String(open.value)),
            ) as Node,
          fallback: () => h("p", { "data-testid": "server-only" }, "server") as Node,
        }) as Node,
      ) as Node;
    }
    await ssrThenHydrate(Page);
    await flush();
    expect(byTestId("server-only")).toBeNull();
    expect(byTestId("browser-only")?.textContent).toBe("false");
    open.value = true;
    expect(byTestId("browser-only")?.textContent).toBe("true");
  });

  it("the dev warning names the server's and the browser's values", async () => {
    await ssrThenHydrate(Layout);
    await flush();
    const logged = warnings().filter((w) => w.includes("<Show>"));
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain("hydration mismatch");
    expect(logged[0]).toContain("server: true");
    expect(logged[0]).toContain("browser: false");
  });

  it("bindings after a mismatched <Show> still hydrate to their own nodes", async () => {
    const clicks = state(0);
    function Page(): Node {
      const visible = compute(() => isSSR);
      return h(
        "div",
        null,
        Show({
          when: visible,
          children: () =>
            h("button", { "data-testid": "server-button", onClick: () => {} }, "x") as Node,
        }) as Node,
        h(
          "button",
          { "data-testid": "after", onClick: () => (clicks.value += 1) },
          compute(() => `clicked ${clicks.value}`),
        ) as Node,
      ) as Node;
    }
    await ssrThenHydrate(Page);
    await flush();
    expect(byTestId("server-button")).toBeNull();
    (byTestId("after") as HTMLElement).click();
    expect(clicks.value).toBe(1);
    expect(byTestId("after")?.textContent).toBe("clicked 1");
  });

  it("a conditional() branch that differs is replaced after hydration", async () => {
    function Page(): Node {
      return h(
        "div",
        null,
        conditional(
          compute(() => isSSR),
          () => h("p", { "data-testid": "then" }, "server") as Node,
          () => h("p", { "data-testid": "else" }, "browser") as Node,
        ),
      ) as Node;
    }
    await ssrThenHydrate(Page);
    await flush();
    expect(byTestId("then")).toBeNull();
    expect(byTestId("else")?.textContent).toBe("browser");
    expect(warnings().some((w) => w.includes("hydration mismatch"))).toBe(true);
  });

  it("a <Switch> case that differs is replaced after hydration", async () => {
    function Page(): Node {
      const where = compute(() => (isSSR ? "server" : "browser"));
      return h(
        "div",
        null,
        Switch({
          children: [
            Match({
              when: compute(() => where.value === "server"),
              children: () => h("p", { "data-testid": "case-server" }, "server") as Node,
            }) as Node,
            Match({
              when: compute(() => where.value === "browser"),
              children: () => h("p", { "data-testid": "case-browser" }, "browser") as Node,
            }) as Node,
          ],
        }) as Node,
      ) as Node;
    }
    await ssrThenHydrate(Page);
    await flush();
    expect(byTestId("case-server")).toBeNull();
    expect(byTestId("case-browser")?.textContent).toBe("browser");
  });

  it("a matching <Show> adopts the server DOM without a warning", async () => {
    function Page(): Node {
      return h(
        "div",
        null,
        Show({
          when: compute(() => true),
          children: () => h("p", { "data-testid": "same" }, "same") as Node,
        }) as Node,
      ) as Node;
    }
    _setSSR(true);
    const html = await renderToString(Page);
    _setSSR(false);
    document.body.innerHTML = `<div id="root">${html}</div>`;
    const serverNode = byTestId("same");
    hydrateApp(Page as never);
    await flush();
    expect(byTestId("same")).toBe(serverNode);
    expect(warnings().filter((w) => w.includes("hydration mismatch"))).toHaveLength(0);
  });
});

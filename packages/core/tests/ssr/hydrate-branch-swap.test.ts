import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";

import { compute, conditional, h, Match, Show, state, Switch } from "@fast/core";

import { _renderOutletSSR, Outlet } from "../../src/dom/layout-outlet";
import { _resetBootState, _setSSR, isSSR } from "../../src/reactivity/env";
import {
  _resetServerWriteWarnings,
  _setServerWriteWarning,
} from "../../src/reactivity/server-writes";
import { _resetBootLoaderData, LOADER_STATE_KEY } from "../../src/router/loader";
import { _routes, registerRoutes } from "../../src/router/routes";
import { _reinitUrlStore } from "../../src/router/url";
import { hydrateApp } from "../../src/ssr/hydrate";
import { renderToString } from "../../src/ssr/render";
import { runWithServerUrl } from "../../src/ssr/server-url";

// PRD-118: a branch the server did not render (a <Show>, <Switch> or conditional
// that differs by environment) is swapped in after hydration. Everything inside
// it, the layout's {children} and the pages under it included, renders fresh.

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function byTestId(id: string): Element | null {
  return document.querySelector(`[data-testid="${id}"]`);
}

let warn: ReturnType<typeof spyOn>;

function warnings(): string[] {
  return warn.mock.calls.map((call: unknown[]) => call.map(String).join(" "));
}

// The page under the layout: markup, an event and reactive text.
const clicks = state(0);
function LoginPage(): Node {
  return h(
    "section",
    null,
    h("p", { "data-testid": "page" }, "Login page") as Node,
    h(
      "button",
      { "data-testid": "page-button", onClick: () => (clicks.value += 1) },
      compute(() => `clicked ${clicks.value}`),
    ) as Node,
  ) as Node;
}

// The reported layout: a <Show> false on the server, true in the browser, around {children}.
function ShowLayout({ children }: { children?: Node }): Node {
  return h(
    "div",
    { "data-testid": "layout" },
    Show({
      when: compute(() => !isSSR),
      children: () =>
        h(
          "div",
          { "data-testid": "branch" },
          h("h1", null, "Log in") as Node,
          children as Node,
        ) as Node,
    }) as Node,
  ) as Node;
}

function InnerLayout({ children }: { children?: Node }): Node {
  return h("div", { "data-testid": "inner-layout" }, children as Node) as Node;
}

async function ssrThenHydrateOutlet(layouts: ((props: { children?: Node }) => Node)[]) {
  _setSSR(true);
  const html = await renderToString(() =>
    _renderOutletSSR({ layouts: layouts as never, page: LoginPage, params: {} }),
  );
  _setSSR(false);
  document.body.innerHTML = `<div id="root">${html}</div>`;
  hydrateApp(Outlet);
  await flush();
}

beforeEach(() => {
  _setSSR(false);
  clicks.value = 0;
  warn = spyOn(console, "warn").mockImplementation(() => {});
  globalThis.location.href = "http://localhost/login";
  _routes.length = 0;
  _reinitUrlStore();
  _resetBootState();
});

afterEach(() => {
  warn.mockRestore();
  _setSSR(true);
  document.body.innerHTML = "";
  _routes.length = 0;
  _resetBootState();
});

// ---------------------------------------------------------------------------
// Task 1: the swapped branch renders its children
// ---------------------------------------------------------------------------

describe("hydrate(): a layout branch swapped in renders the page", () => {
  it("a <Show> false on the server shows the layout's {children} after hydration", async () => {
    registerRoutes([{ path: "/login", page: LoginPage, layouts: [ShowLayout] }]);
    await ssrThenHydrateOutlet([ShowLayout]);
    expect(byTestId("branch")).not.toBeNull();
    expect(byTestId("page")?.textContent).toBe("Login page");
  });

  it("events and reactive text in the swapped page work", async () => {
    registerRoutes([{ path: "/login", page: LoginPage, layouts: [ShowLayout] }]);
    await ssrThenHydrateOutlet([ShowLayout]);
    (byTestId("page-button") as HTMLElement).click();
    expect(clicks.value).toBe(1);
    expect(byTestId("page-button")?.textContent).toBe("clicked 1");
  });

  it("a nested layout's Outlet inside the branch shows its page", async () => {
    registerRoutes([{ path: "/login", page: LoginPage, layouts: [ShowLayout, InnerLayout] }]);
    await ssrThenHydrateOutlet([ShowLayout, InnerLayout]);
    expect(byTestId("inner-layout")).not.toBeNull();
    expect(byTestId("page")?.textContent).toBe("Login page");
    (byTestId("page-button") as HTMLElement).click();
    expect(byTestId("page-button")?.textContent).toBe("clicked 1");
  });

  it("the page appears once", async () => {
    registerRoutes([{ path: "/login", page: LoginPage, layouts: [ShowLayout, InnerLayout] }]);
    await ssrThenHydrateOutlet([ShowLayout, InnerLayout]);
    expect(document.querySelectorAll('[data-testid="page"]')).toHaveLength(1);
  });

  it("a <Switch> case swapped in shows the layout's {children}", async () => {
    function SwitchLayout({ children }: { children?: Node }): Node {
      return h(
        "div",
        null,
        Switch({
          children: [
            Match({
              when: compute(() => isSSR),
              children: () => h("p", { "data-testid": "server-case" }, "server") as Node,
            }) as Node,
            Match({
              when: compute(() => !isSSR),
              children: () => h("div", { "data-testid": "branch" }, children as Node) as Node,
            }) as Node,
          ],
        }) as Node,
      ) as Node;
    }
    registerRoutes([{ path: "/login", page: LoginPage, layouts: [SwitchLayout] }]);
    await ssrThenHydrateOutlet([SwitchLayout]);
    expect(byTestId("server-case")).toBeNull();
    expect(byTestId("page")?.textContent).toBe("Login page");
  });

  it("a conditional() branch swapped in shows the layout's {children}", async () => {
    function IfLayout({ children }: { children?: Node }): Node {
      return h(
        "div",
        null,
        conditional(
          compute(() => !isSSR),
          () => h("div", { "data-testid": "branch" }, children as Node) as Node,
        ),
      ) as Node;
    }
    registerRoutes([{ path: "/login", page: LoginPage, layouts: [IfLayout] }]);
    await ssrThenHydrateOutlet([IfLayout]);
    expect(byTestId("page")?.textContent).toBe("Login page");
  });
});

describe("hydrate(): a loader page and an Outlet left out of the document", () => {
  afterEach(() => {
    _resetBootLoaderData();
  });

  it("a loader page inside a swapped branch shows the server's data without fetching", async () => {
    _resetBootLoaderData();
    function LoaderPage({ data }: { data?: { name: string } }): Node {
      return h("p", { "data-testid": "loaded" }, data?.name ?? "none") as Node;
    }
    registerRoutes([{ path: "/login", page: LoaderPage, layouts: [ShowLayout], loader: true }]);
    const fetchSpy = spyOn(globalThis, "fetch");
    try {
      _setSSR(true);
      const html = await renderToString(
        () =>
          _renderOutletSSR({
            layouts: [ShowLayout] as never,
            page: LoaderPage as never,
            params: {},
            data: { name: "ann" },
          }),
        { state: { [LOADER_STATE_KEY]: { href: "/login", data: { name: "ann" } } } },
      );
      _setSSR(false);
      document.body.innerHTML = `<div id="root">${html}</div>`;
      hydrateApp(Outlet);
      await flush();
      expect(byTestId("loaded")?.textContent).toBe("ann");
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("an Outlet built while hydrating but never inserted does not render its page", async () => {
    let pageRuns = 0;
    function CountedPage(): Node {
      pageRuns += 1;
      return h("p", { "data-testid": "counted" }, "counted") as Node;
    }
    // Takes {children} and never puts it in the document.
    function DropsChildren(_props: { children?: Node }): Node {
      return h("div", { "data-testid": "dropping-layout" }, "no page here") as Node;
    }
    registerRoutes([{ path: "/login", page: CountedPage, layouts: [DropsChildren] }]);
    _setSSR(true);
    const html = await renderToString(() =>
      _renderOutletSSR({ layouts: [DropsChildren] as never, page: CountedPage, params: {} }),
    );
    _setSSR(false);
    document.body.innerHTML = `<div id="root">${html}</div>`;
    pageRuns = 0;
    hydrateApp(Outlet);
    const hydrationRuns = pageRuns;
    await flush();
    expect(pageRuns).toBe(hydrationRuns);
    expect(byTestId("counted")).toBeNull();
  });
});

describe("hydrate(): a component's children inside a swapped branch", () => {
  it("children passed to a component render fresh, with their events", async () => {
    function Card({ children }: { children?: Node }): Node {
      return h(
        "div",
        null,
        Show({
          when: compute(() => !isSSR),
          children: () => h("div", { "data-testid": "card" }, children as Node) as Node,
        }) as Node,
      ) as Node;
    }
    function Page(): Node {
      return h(
        "main",
        null,
        h(
          Card,
          null,
          h(
            "button",
            { "data-testid": "card-button", onClick: () => (clicks.value += 1) },
            compute(() => `card ${clicks.value}`),
          ),
        ) as Node,
      ) as Node;
    }
    _setSSR(true);
    const html = await renderToString(Page);
    _setSSR(false);
    document.body.innerHTML = `<div id="root">${html}</div>`;
    hydrateApp(Page as never);
    await flush();
    expect(byTestId("card-button")?.textContent).toBe("card 0");
    (byTestId("card-button") as HTMLElement).click();
    expect(byTestId("card-button")?.textContent).toBe("card 1");
  });
});

// ---------------------------------------------------------------------------
// Task 2: the warning says where and why
// ---------------------------------------------------------------------------

describe("hydrate(): the mismatch warning", () => {
  afterEach(() => {
    _setServerWriteWarning(false);
    _resetServerWriteWarnings();
  });

  it("names the compiler-recorded file, line and expression and both values", async () => {
    function Page(): Node {
      return h(
        "div",
        null,
        Show({
          when: compute(() => !isSSR),
          __loc: "routes/auth/_layout.tsx:8:5",
          __expr: "!!authPreset",
          children: () => h("p", null, "x") as Node,
        } as never) as Node,
      ) as Node;
    }
    _setSSR(true);
    const html = await renderToString(Page);
    _setSSR(false);
    document.body.innerHTML = `<div id="root">${html}</div>`;
    hydrateApp(Page as never);
    await flush();
    const logged = warnings().filter((w) => w.includes("hydration mismatch"));
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain("<Show>");
    expect(logged[0]).toContain("routes/auth/_layout.tsx:8");
    expect(logged[0]).toContain("when={!!authPreset}");
    expect(logged[0]).toContain("server: false");
    expect(logged[0]).toContain("browser: true");
  });

  it("names the server write that was ignored during the same request", async () => {
    const mode = state<string | null>(null);
    function Page(): Node {
      mode.value = "login"; // ignored-write
      return h(
        "div",
        null,
        Show({
          when: compute(() => mode.value !== null),
          children: () => h("p", null, "x") as Node,
        }) as Node,
      ) as Node;
    }
    _setServerWriteWarning(true);
    _setSSR(true);
    const html = await runWithServerUrl(new Request("http://localhost/login"), "/login", () =>
      renderToString(Page),
    );
    _setSSR(false);
    _setServerWriteWarning(false);
    // The browser accepts the write the server ignored, which is the mismatch.
    mode.value = null;
    document.body.innerHTML = `<div id="root">${html}</div>`;
    hydrateApp(Page as never);
    await flush();
    const logged = warnings().filter((w) => w.includes("hydration mismatch"));
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain("hydrate-branch-swap.test.ts:");
    expect(logged[0]).toContain("ignored");
  });

  it("a <Switch> warning names each case's expression", async () => {
    function Page(): Node {
      return h(
        "div",
        null,
        Switch({
          __loc: "routes/a.tsx:3:1",
          children: [
            Match({
              when: compute(() => isSSR),
              __expr: "onServer",
              children: () => h("p", null, "s") as Node,
            } as never) as Node,
            Match({
              when: compute(() => !isSSR),
              __expr: "inBrowser",
              children: () => h("p", null, "b") as Node,
            } as never) as Node,
          ],
        } as never) as Node,
      ) as Node;
    }
    _setSSR(true);
    const html = await renderToString(Page);
    _setSSR(false);
    document.body.innerHTML = `<div id="root">${html}</div>`;
    hydrateApp(Page as never);
    await flush();
    const logged = warnings().filter((w) => w.includes("hydration mismatch"));
    expect(logged[0]).toContain("<Switch>");
    expect(logged[0]).toContain("routes/a.tsx:3");
    expect(logged[0]).toContain("when={onServer}");
    expect(logged[0]).toContain("when={inBrowser}");
  });

  it("a <Switch on> warning names each case's is value and the default", async () => {
    function Page(): Node {
      return h(
        "div",
        null,
        Switch({
          on: compute(() => (isSSR ? "server" : "browser")),
          __loc: "routes/a.tsx:3:1",
          children: [
            Match({
              is: "server",
              __expr: '"server"',
              children: () => h("p", null, "s") as Node,
            } as never) as Node,
            Match({
              default: true,
              children: () => h("p", null, "d") as Node,
            } as never) as Node,
          ],
        } as never) as Node,
      ) as Node;
    }
    _setSSR(true);
    const html = await renderToString(Page);
    _setSSR(false);
    document.body.innerHTML = `<div id="root">${html}</div>`;
    hydrateApp(Page as never);
    await flush();
    const logged = warnings().filter((w) => w.includes("hydration mismatch"));
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain("<Switch>");
    expect(logged[0]).toContain("routes/a.tsx:3");
    expect(logged[0]).toContain('server: case 0 (is={"server"})');
    expect(logged[0]).toContain("browser: case 1 (default)");
  });
});

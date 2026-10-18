import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _reinitUrlStore, navigate, Outlet, registerRoutes, setActivePattern } from "@fast/core";

import { setTitleConfig } from "../../src/client";
import { _setHardNavigate } from "../../src/dom/layout-outlet";
import { _resetBootState, _setSSR } from "../../src/reactivity/env";
import { _resetBootLoaderData } from "../../src/router/loader";
import { readNavigationPath } from "../../src/router/nav-url";
import { _routes } from "../../src/router/routes";

// PRD-125 task 4: client navigation sets document.title from the same resolver the
// server uses, in every navigation mode.

function Page(): Node {
  const el = document.createElement("div");
  el.className = "page";
  return el;
}

function Layout({ children }: { children: Node }): Node {
  const el = document.createElement("section");
  el.appendChild(children);
  return el;
}

const SHOP = { title: "Catalog", titleTemplate: "%s - Shop" };

let answers = new Map<string, unknown>();
const originalFetch = globalThis.fetch;
let container: HTMLElement | null = null;

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

async function go(path: string): Promise<void> {
  navigate(`http://localhost${path}`);
  await settle();
}

function start(): void {
  container = document.createElement("div");
  document.body.appendChild(container);
  container.appendChild(Outlet({}));
}

beforeEach(() => {
  _setSSR(false);
  _routes.length = 0;
  setActivePattern("");
  window.location.href = "http://localhost/";
  _reinitUrlStore();
  _resetBootState();
  _resetBootLoaderData();
  setTitleConfig({});
  document.title = "Before";
  answers = new Map();
  _setHardNavigate(() => {});
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input), "http://localhost/");
    const target = readNavigationPath(url.pathname);
    return Response.json(answers.get(target?.path ?? url.pathname) ?? {});
  }) as typeof fetch;
});

afterEach(() => {
  container?.remove();
  container = null;
  globalThis.fetch = originalFetch;
  _setHardNavigate(null);
  setTitleConfig({});
  _setSSR(true);
});

// ---------------------------------------------------------------------------
// Task 4: client navigation
// ---------------------------------------------------------------------------

describe("client navigation: document.title", () => {
  it("a page title, wrapped by its layouts and the config template", async () => {
    setTitleConfig({ titleTemplate: "%s | App" });
    registerRoutes([
      { path: "/", page: Page },
      {
        path: "/shop/deals",
        page: Page,
        title: "Deals",
        layouts: [Layout, Layout],
        layoutTitles: [{ titleTemplate: "%s | Site" }, SHOP],
      },
    ]);
    start();
    await go("/shop/deals");
    expect(document.title).toBe("Deals - Shop | Site | App");
  });

  it("no page title: the nearest layout title, templated", async () => {
    registerRoutes([
      { path: "/", page: Page },
      { path: "/shop", page: Page, layouts: [Layout], layoutTitles: [SHOP] },
    ]);
    start();
    await go("/shop");
    expect(document.title).toBe("Catalog - Shop");
  });

  it("title(params, { data }) on a loader route, once its data arrives", async () => {
    answers.set("/items/7", { data: { name: "Lamp" } });
    registerRoutes([
      { path: "/", page: Page },
      {
        path: "/items/:id",
        page: Page,
        loader: true,
        title: (params: { id: string }, { data }: { data: { name: string } }) =>
          `${data.name} #${params.id}`,
      },
    ]);
    start();
    await go("/items/7");
    expect(document.title).toBe("Lamp #7");
  });

  it("no title anywhere: the config title, then Fast App, never the last page's", async () => {
    registerRoutes([
      { path: "/", page: Page },
      { path: "/titled", page: Page, title: "Titled" },
      { path: "/bare", page: Page },
    ]);
    start();
    await go("/titled");
    expect(document.title).toBe("Titled");
    await go("/bare");
    expect(document.title).toBe("Fast App");

    setTitleConfig({ title: "Riffline", titleTemplate: "%s | Riffline" });
    await go("/titled");
    expect(document.title).toBe("Titled | Riffline");
    await go("/bare");
    expect(document.title).toBe("Riffline");
  });

  it("a server navigation: the title the partial sends", async () => {
    answers.set("/served", { html: "<p>served</p>", head: { title: "From the server" } });
    registerRoutes([
      { path: "/", page: Page },
      { path: "/served", page: Page, serverNav: true, title: "Client copy" },
    ]);
    start();
    await go("/served");
    expect(document.title).toBe("From the server");
  });

  it("a malformed layout template: the page still renders and the title is left alone", async () => {
    const errors: unknown[] = [];
    let before = "";
    const originalError = console.error;
    console.error = (...args: unknown[]) => errors.push(args);
    try {
      registerRoutes([
        { path: "/", page: Page },
        {
          path: "/bad",
          page: Page,
          title: "Bad",
          layouts: [Layout],
          layoutTitles: [{ titleTemplate: "Site" }],
        },
      ]);
      start();
      await settle();
      before = document.title;
      await go("/bad");
    } finally {
      console.error = originalError;
    }
    expect(container?.querySelector(".page")).not.toBeNull();
    expect(document.title).toBe(before);
    expect(errors).toHaveLength(1);
  });
});

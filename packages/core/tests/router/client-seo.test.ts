import { useDom } from "../setup/dom";

useDom();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _reinitUrlStore, navigate, Outlet, registerRoutes, setActivePattern } from "@fast/core";

import { setSeoConfig, setTitleConfig } from "../../src/client";
import { _setHardNavigate } from "../../src/dom/layout-outlet";
import { _resetBootState, _setSSR } from "../../src/reactivity/env";
import { _clearSeoConfig } from "../../src/router/client-seo";
import { _resetBootLoaderData } from "../../src/router/loader";
import { readNavigationPath } from "../../src/router/nav-url";
import { _routes } from "../../src/router/routes";

// PRD-127 task 2: client navigation updates the description and Open Graph tags, as
// PRD-125 updates the title.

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

function tag(selector: string, attribute = "content"): string | null | undefined {
  const el = document.head.querySelector(selector);
  return el === null ? undefined : el.getAttribute(attribute);
}

function clearHead(): void {
  for (const el of document.head.querySelectorAll("meta, link")) el.remove();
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
  _clearSeoConfig();
  clearHead();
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
  _clearSeoConfig();
  clearHead();
  _setSSR(true);
});

// ---------------------------------------------------------------------------
// Task 2: client navigation
// ---------------------------------------------------------------------------

describe("client navigation: SEO tags", () => {
  it("sets every tag from the page, its layouts and the config", async () => {
    setTitleConfig({ titleTemplate: "%s | App" });
    setSeoConfig({ description: "Default", image: "/og.png", origin: "https://example.com" });
    registerRoutes([
      { path: "/", page: Page },
      {
        path: "/posts/:slug",
        page: Page,
        title: "Post",
        description: (params: { slug: string }) => `About ${params.slug}`,
        layouts: [Layout],
        layoutTitles: [{ image: "/layout.png" }],
      },
    ]);
    start();
    await go("/posts/hello");
    expect(document.title).toBe("Post | App");
    expect(tag('meta[name="description"]')).toBe("About hello");
    expect(tag('link[rel="canonical"]', "href")).toBe("https://example.com/posts/hello");
    expect(tag('meta[property="og:title"]')).toBe("Post | App");
    expect(tag('meta[property="og:description"]')).toBe("About hello");
    expect(tag('meta[property="og:url"]')).toBe("https://example.com/posts/hello");
    expect(tag('meta[property="og:image"]')).toBe("https://example.com/layout.png");
    expect(tag('meta[property="og:type"]')).toBe("website");
    expect(tag('meta[name="twitter:card"]')).toBe("summary_large_image");
  });

  it("updates the tags already in the head, and removes one that no longer resolves", async () => {
    setSeoConfig({ origin: "https://example.com" });
    registerRoutes([
      { path: "/", page: Page },
      { path: "/a", page: Page, description: "A", image: "/a.png" },
      { path: "/b", page: Page },
    ]);
    start();
    await go("/a");
    expect(document.head.querySelectorAll('meta[name="description"]')).toHaveLength(1);
    await go("/b");
    expect(tag('meta[name="description"]')).toBeUndefined();
    expect(tag('meta[property="og:image"]')).toBeUndefined();
    expect(tag('meta[name="twitter:card"]')).toBe("summary");
    expect(tag('link[rel="canonical"]', "href")).toBe("https://example.com/b");
    await go("/a");
    expect(document.head.querySelectorAll('meta[name="description"]')).toHaveLength(1);
    expect(tag('meta[name="description"]')).toBe("A");
  });

  it("description(params, { data }) on a loader route, once its data arrives", async () => {
    setSeoConfig({ origin: "https://example.com" });
    answers.set("/items/7", { data: { summary: "A lamp" } });
    registerRoutes([
      { path: "/", page: Page },
      {
        path: "/items/:id",
        page: Page,
        loader: true,
        description: (_params: unknown, { data }: { data: { summary: string } }) => data.summary,
      },
    ]);
    start();
    await go("/items/7");
    expect(tag('meta[name="description"]')).toBe("A lamp");
  });

  it("a server navigation: the description and image the partial sends", async () => {
    setSeoConfig({ origin: "https://example.com" });
    answers.set("/served", {
      html: "<p>served</p>",
      head: {
        title: "From the server",
        description: "Server description",
        image: "https://example.com/s.png",
      },
    });
    registerRoutes([
      { path: "/", page: Page },
      { path: "/served", page: Page, serverNav: true, description: "Client copy" },
    ]);
    start();
    await go("/served");
    expect(tag('meta[name="description"]')).toBe("Server description");
    expect(tag('meta[property="og:title"]')).toBe("From the server");
    expect(tag('meta[property="og:image"]')).toBe("https://example.com/s.png");
    expect(tag('meta[property="og:url"]')).toBe("https://example.com/served");
  });

  it("a javascript: image never reaches the head", async () => {
    setSeoConfig({ origin: "https://example.com" });
    registerRoutes([
      { path: "/", page: Page },
      { path: "/x", page: Page, image: "javascript:alert(1)" },
    ]);
    start();
    await go("/x");
    expect(tag('meta[property="og:image"]')).toBeUndefined();
  });

  it("no seo config: the head is left alone", async () => {
    registerRoutes([
      { path: "/", page: Page },
      { path: "/a", page: Page, description: "A" },
    ]);
    start();
    await go("/a");
    expect(document.head.querySelectorAll("meta, link")).toHaveLength(0);
  });
});

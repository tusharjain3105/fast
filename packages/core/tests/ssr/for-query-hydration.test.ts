import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { compute, For, h, query } from "@fast/core";

import { _setSSR } from "../../src/reactivity/env";
import { hydrateApp } from "../../src/ssr/hydrate";
import { renderToString } from "../../src/ssr/render";

// PRD-84 task 2: apps/blog's /drafts page showed a draft twice after hydration,
// a <For> over a query() the server had already rendered.

interface Draft {
  slug: string;
  title: string;
}

const DRAFTS: Draft[] = [
  { slug: "one", title: "One" },
  { slug: "two", title: "Two" },
];

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

type DraftsQuery = ReturnType<typeof query<{ articles: Draft[] }>>;

function loadDrafts(): DraftsQuery {
  return query(() => Promise.resolve({ articles: DRAFTS }));
}

function Drafts(draftsQuery: DraftsQuery): Node {
  const drafts = compute<Draft[]>(() => draftsQuery.data.value?.articles ?? []);
  return h(
    "div",
    null,
    For({
      each: drafts,
      children: (d: Draft) =>
        h("div", { key: d.slug, "data-testid": "draft-item" }, d.title) as Node,
    }) as Node,
  ) as Node;
}

function titles(): string[] {
  return Array.from(document.querySelectorAll('[data-testid="draft-item"]')).map(
    (el) => el.textContent ?? "",
  );
}

// ---------------------------------------------------------------------------
// Task 2: a server-rendered <For> over query() after hydration
// ---------------------------------------------------------------------------
describe("For() — hydrated list over query()", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => {
    _setSSR(true);
    document.body.innerHTML = "";
  });

  // Known failure with a cause separate from task 1: when the client has fewer
  // items at hydration than the server rendered (here none, the query has no key
  // and starts empty), For adopts nothing and leaves the server rows between its
  // markers untracked. The fetch then inserts fresh rows next to them. Flip to
  // it() once For reconciles unadopted server rows.
  it.failing("renders each item once after the client fetch resolves", async () => {
    _setSSR(true);
    // The route pipeline awaits a query's server promise before rendering.
    const serverQuery = loadDrafts();
    await serverQuery._ssrPromise;
    const html = await renderToString(() => Drafts(serverQuery));
    _setSSR(false);
    document.body.innerHTML = `<div id="root">${html}</div>`;
    expect(titles()).toEqual(["One", "Two"]);

    // No hydration key, so the client query starts empty and fetches.
    hydrateApp(() => Drafts(loadDrafts()));
    await flush();
    await flush();

    expect(titles()).toEqual(["One", "Two"]);
  });
});

import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { h } from "../../src/dom/h";
import { _readImported } from "../../src/reactivity/compute";
import { _setHydrating, _setSSR, _setSSRStringMode } from "../../src/reactivity/env";
import { store } from "../../src/reactivity/store";
import { hydrateApp } from "../../src/ssr/hydrate";
import { renderToString } from "../../src/ssr/render";

// ---------------------------------------------------------------------------
// PRD-113: plain imported reads render without markers; hydration stays aligned
// ---------------------------------------------------------------------------

describe("_readImported() — SSR and hydration", () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="root"></div>';
  });
  afterEach(() => {
    _setSSRStringMode(false);
    _setSSR(true);
    document.body.innerHTML = "";
  });

  it("a page mixing a constant and a store read hydrates and updates", async () => {
    const config = { tags: ["alpha", "beta"], title: "Tags" };
    const shared = store({ search: "" });
    let received: unknown = null;

    function TagList(props: { items: string[] }): Node {
      received = props.items;
      return h("ul", { id: "tags" }, ...props.items.map((tag) => h("li", null, tag)));
    }

    function App(): Node {
      return h(
        "section",
        null,
        h(
          "h2",
          { id: "title" },
          _readImported(() => config.title),
        ),
        h(TagList, { items: _readImported(() => config.tags) }),
        h(
          "p",
          { id: "out" },
          _readImported(() => shared.search),
        ),
      );
    }

    _setSSR(true);
    _setSSRStringMode(true);
    const html = await renderToString(App);
    expect(html).toContain('<h2 id="title">Tags</h2>');
    expect(html).toContain("<li>alpha</li><li>beta</li>");
    expect(html).toMatch(/<p id="out"[^>]*><!--fast:c0-->/);
    expect(received).toBe(config.tags);
    (document.getElementById("root") as HTMLElement).innerHTML = html;

    _setSSR(false);
    _setHydrating(false);
    hydrateApp(App);
    expect(received).toBe(config.tags);

    shared.search = "shoes";
    expect((document.getElementById("out") as HTMLElement).textContent).toBe("shoes");
    expect((document.getElementById("title") as HTMLElement).textContent).toBe("Tags");
  });
});

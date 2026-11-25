import { useDom } from "../setup/dom";

useDom();

import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";

import { compute, h, Show, state } from "@fast/core";

import { trustedHtml } from "../../src/dom/trusted-html";
import { _setSSR, isHydrating } from "../../src/reactivity/env";
import { hydrateApp } from "../../src/ssr/hydrate";
import { renderToString } from "../../src/ssr/render";

async function ssrThenHydrate(factory: () => Node): Promise<string> {
  _setSSR(true);
  const html = await renderToString(factory);
  _setSSR(false);
  document.body.innerHTML = `<div id="root">${html}</div>`;
  hydrateApp(factory as never);
  return html;
}

const POST = '<h2 id="title">Title</h2><p>One &amp; <em>two</em></p>';

let warn: ReturnType<typeof spyOn>;
let error: ReturnType<typeof spyOn>;

beforeEach(() => {
  _setSSR(false);
  warn = spyOn(console, "warn");
  error = spyOn(console, "error");
});
afterEach(() => {
  _setSSR(true);
  document.body.innerHTML = "";
  warn.mockRestore();
  error.mockRestore();
});

// The server's nodes inside the element, captured before hydration runs.
function serverNodes(selector: string): Node[] {
  const el = document.querySelector(selector) as Element;
  return Array.from(el.querySelectorAll("*"));
}

function silent(): void {
  expect(warn).not.toHaveBeenCalled();
  expect(error).not.toHaveBeenCalled();
}

// ---------------------------------------------------------------------------
// Task 1: hydration adopts the server's content
// ---------------------------------------------------------------------------

describe("innerHTML: hydration adoption", () => {
  it("a static value: the server's nodes stay, untouched, with no warning", async () => {
    let built = 0;
    function Page(): Node {
      built++;
      return h("article", { id: "post", innerHTML: trustedHtml(POST) });
    }
    _setSSR(true);
    const html = await renderToString(Page);
    _setSSR(false);
    expect(html).toContain(`<article id="post" data-fast-html>${POST}</article>`);
    document.body.innerHTML = `<div id="root">${html}</div>`;
    const before = serverNodes("#post");
    hydrateApp(Page as never);
    expect(built).toBe(2);
    expect(serverNodes("#post")).toEqual(before);
    for (let i = 0; i < before.length; i++) expect(serverNodes("#post")[i]).toBe(before[i]);
    silent();
  });

  it("a reactive value: adopted without a re-parse, then replaced on change", async () => {
    let body: ReturnType<typeof state<string>> | null = null;
    let rendered = 0;
    function Page(): Node {
      const b = state(POST);
      if (isHydrating) body = b;
      return h(
        "main",
        null,
        h("div", {
          id: "live",
          innerHTML: compute(() => trustedHtml(b.value)),
          onRender: () => rendered++,
        }),
      );
    }
    await ssrThenHydrate(Page);
    const live = document.getElementById("live") as HTMLElement;
    const before = serverNodes("#live");
    expect(before.length).toBe(3);
    const em = live.querySelector("em");
    expect(serverNodes("#live").every((node, i) => node === before[i])).toBe(true);
    expect(live.querySelector("em")).toBe(em);
    silent();

    (body as unknown as { value: string }).value = "<p>Changed</p>";
    expect(live.innerHTML).toBe("<p>Changed</p>");
    expect(rendered).toBe(1);
    silent();
  });

  it("markup inside the HTML that looks like Fast's is never bound or checked", async () => {
    // Server output pasted in as trusted HTML: hydration markers, an event id and a
    // control-flow pair, all ahead of the real ones in document order.
    const foreign =
      '<p data-fast-ev="e0" id="fake-ev" data-fast-hydratable="true"><!--fast:c0-->stale<!--/fast--></p>' +
      '<!--show:cf0--><b id="fake-show">fake</b><!--/show:cf0:1:1.1.1-->';
    let count: ReturnType<typeof state<number>> | null = null;
    let open: ReturnType<typeof state<boolean>> | null = null;
    let clicks = 0;
    function Page(): Node {
      const n = state(1);
      const o = state(true);
      if (isHydrating) {
        count = n;
        open = o;
      }
      return h(
        "main",
        null,
        h("aside", { id: "pasted", innerHTML: trustedHtml(foreign) }),
        h(
          "button",
          { id: "real", onClick: () => clicks++ },
          compute(() => n.value),
        ),
        Show({
          when: o,
          children: () => h("section", { id: "shown" }, "Shown") as Node,
        }) as Node,
      );
    }
    await ssrThenHydrate(Page);
    const pasted = document.getElementById("pasted") as HTMLElement;
    const pastedBefore = pasted.innerHTML;

    (document.getElementById("fake-ev") as HTMLElement).click();
    expect(clicks).toBe(0);
    (document.getElementById("real") as HTMLElement).click();
    expect(clicks).toBe(1);

    (count as unknown as { value: number }).value = 2;
    expect(document.getElementById("real")?.textContent).toBe("2");
    (open as unknown as { value: boolean }).value = false;
    expect(document.getElementById("shown")).toBeNull();
    expect(document.getElementById("fake-show")).not.toBeNull();
    expect(pasted.innerHTML).toBe(pastedBefore);
    silent();
  });
});

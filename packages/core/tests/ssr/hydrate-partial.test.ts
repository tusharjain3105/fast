import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { compute, h, state } from "@fast/core";

import { _setSSR } from "../../src/reactivity/env";
import { _hydrateInto } from "../../src/ssr/hydrate";
import { renderToString } from "../../src/ssr/render";

// Mirrors what a server-nav partial render produces: a page rendered on its own
// (no layout), which the client then hydrates into a scoped container.
function Detail(): Node {
  const count = state(0);
  return h(
    "section",
    null,
    h("button", { onClick: () => count.value++, "data-testid": "inc" }, "inc") as Node,
    h(
      "span",
      null,
      compute(() => `Count: ${count.value}`),
    ) as Node,
  ) as Node;
}

// Split renderToString output into { html, state } like the dev server's
// X-Fast-Nav branch does.
async function renderPartial(
  factory: () => Node,
): Promise<{ html: string; state: Record<string, unknown> }> {
  _setSSR(true);
  const full = await renderToString(factory);
  _setSSR(false);
  const m = full.match(/<script id="fast-state" type="application\/json">([\s\S]*?)<\/script>/);
  const state = m ? JSON.parse(m[1]) : {};
  const html = full.replace(/<script id="fast-state"[\s\S]*?<\/script>/, "");
  return { html, state };
}

beforeEach(() => _setSSR(false));
afterEach(() => {
  _setSSR(true);
  document.body.innerHTML = "";
});

describe("_hydrateInto — nav-fetch partial hydration", () => {
  it("wires events and reactive text on a scoped fragment, then swaps it in", async () => {
    const { html, state } = await renderPartial(Detail);
    expect(html).toContain("Count: 0");

    // Parse the partial into a detached fragment and hydrate it in place.
    const tpl = document.createElement("template");
    tpl.innerHTML = html;
    const frag = tpl.content;

    _hydrateInto(frag, () => void Detail(), state);

    // Swap into the document, then prove interactivity survived.
    const root = document.createElement("div");
    root.appendChild(frag);
    document.body.appendChild(root);

    expect(root.textContent).toContain("Count: 0");
    root.querySelector<HTMLButtonElement>('[data-testid="inc"]')?.click();
    await Promise.resolve();
    expect(root.textContent).toContain("Count: 1");
  });
});

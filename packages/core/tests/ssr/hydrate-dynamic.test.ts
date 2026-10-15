import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { compute, h, state } from "@fast/core";

import { _resetDynamicIds, Dynamic } from "../../src/dom/dynamic";
import { _setSSR } from "../../src/reactivity/env";
import { _hydrateInto, hydrateApp } from "../../src/ssr/hydrate";
import { patchDynamicHoles, renderPPRHoles, renderPPRShell } from "../../src/ssr/ppr";
import { renderToString } from "../../src/ssr/render";

// PRD-103: a PPR page hydrates, and each <Dynamic> hole is hydrated in place
// once it is patched in, scoped like a nav partial.

function Greeting(): Node {
  const clicks = state(0);
  return h(
    "button",
    { "data-testid": "hole", onClick: () => clicks.value++ },
    compute(() => `hole ${clicks.value}`),
  ) as Node;
}

// The shape the compiler emits: the fallback and the children as thunks.
function Page(): Node {
  const outer = state(0);
  return h(
    "section",
    null,
    h(
      "button",
      { "data-testid": "before", onClick: () => outer.value++ },
      compute(() => `before ${outer.value}`),
    ) as Node,
    h(
      Dynamic,
      {
        fallback: () =>
          h("button", { "data-testid": "fallback", onClick: () => {} }, "wait") as Node,
      },
      (() => h(Greeting, null)) as unknown as Node,
    ) as Node,
    h(
      "button",
      { "data-testid": "after", onClick: () => outer.value++ },
      compute(() => `after ${outer.value}`),
    ) as Node,
  ) as Node;
}

async function serveShell(): Promise<{ root: HTMLElement; holes: Map<string, string> }> {
  _setSSR(true);
  const shell = await renderPPRShell(Page);
  const holes = await renderPPRHoles(Page);
  _setSSR(false);
  document.body.innerHTML = `<div id="root">${shell}</div>`;
  return { root: document.getElementById("root") as HTMLElement, holes };
}

function byTestId(id: string): HTMLElement {
  const el = document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  if (el === null) throw new Error(`no [data-testid="${id}"]`);
  return el;
}

function captureWarnings(fn: () => void): string[] {
  const warnings: string[] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args.join(" "));
  };
  try {
    fn();
  } finally {
    console.warn = original;
  }
  return warnings;
}

beforeEach(() => {
  _setSSR(false);
  _resetDynamicIds();
});
afterEach(() => {
  _setSSR(true);
  document.body.innerHTML = "";
});

// ---------------------------------------------------------------------------
// Task 1: server ids inside a hole are scoped to the hole
// ---------------------------------------------------------------------------
describe("Dynamic() — hole ids", () => {
  it("the shell numbers the content after a hole as if the hole were not there", async () => {
    _setSSR(true);
    const shell = await renderPPRShell(Page);
    _setSSR(false);
    // before is e0, the fallback is numbered apart, so after is e1, not e2.
    expect(shell).toMatch(
      /data-testid="after"[^>]*data-fast-ev="e1"|data-fast-ev="e1"[^>]*data-testid="after"/,
    );
  });

  it("a hole's content numbers its ids from zero", async () => {
    _setSSR(true);
    const holes = await renderPPRHoles(Page);
    _setSSR(false);
    expect(holes.get("d0")).toContain('data-fast-ev="e0"');
    expect(holes.get("d0")).toContain("<!--fast:c0-->");
  });
});

// ---------------------------------------------------------------------------
// Task 2: hydrating a PPR page and its holes
// ---------------------------------------------------------------------------
describe("hydrateApp() — PPR holes", () => {
  it("a hole patched before boot is hydrated, and the shell around it too", async () => {
    const { root, holes } = await serveShell();
    patchDynamicHoles(root, holes);
    const holeButton = byTestId("hole");

    const warnings = captureWarnings(() => hydrateApp(Page));

    expect(warnings).toEqual([]);
    // Adopted, not rebuilt.
    expect(byTestId("hole")).toBe(holeButton);
    byTestId("hole").click();
    expect(byTestId("hole").textContent).toBe("hole 1");
    byTestId("after").click();
    expect(byTestId("after").textContent).toBe("after 1");
    expect(byTestId("before").textContent).toBe("before 1");
    // The shell's handlers did not land on the hole's elements.
    expect(byTestId("hole").textContent).toBe("hole 1");
  });

  it("a hole patched after boot is hydrated when the patch lands", async () => {
    const { root, holes } = await serveShell();

    const warnings = captureWarnings(() => hydrateApp(Page));
    expect(byTestId("fallback").textContent).toBe("wait");
    patchDynamicHoles(root, holes);

    expect(warnings).toEqual([]);
    byTestId("hole").click();
    expect(byTestId("hole").textContent).toBe("hole 1");
    byTestId("before").click();
    expect(byTestId("before").textContent).toBe("before 1");
  });

  it("a page rendered without holes (a nav partial) hydrates the Dynamic's children inline", async () => {
    _setSSR(true);
    const full = await renderToString(Page);
    _setSSR(false);
    const html = full.replace(/<script id="fast-state"[\s\S]*?<\/script>/, "");
    const tpl = document.createElement("template");
    tpl.innerHTML = html;
    const frag = tpl.content;

    const warnings = captureWarnings(() => _hydrateInto(frag, () => void Page(), {}));
    const container = document.createElement("div");
    container.appendChild(frag);
    document.body.appendChild(container);

    expect(warnings).toEqual([]);
    byTestId("hole").click();
    expect(byTestId("hole").textContent).toBe("hole 1");
    byTestId("after").click();
    expect(byTestId("after").textContent).toBe("after 1");
  });
});

import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _setSSR, compute, h, state } from "@fast/core";

import { hydrate, hydrateApp } from "../../src/ssr/hydrate";
import { renderToString } from "../../src/ssr/render";

// Counter: a div with a button (onClick) + reactive text child. h() tags the div
// data-fast-hydratable (reactive child) and the button data-fast-ev (event).
function Counter(): Node {
  const count = state(0);
  return h(
    "div",
    null,
    h(
      "button",
      {
        onClick: () => {
          count.value++;
        },
      },
      "inc",
    ) as Node,
    compute(() => `Count: ${count.value}`),
  ) as Node;
}

async function renderAndMount(component: () => Node): Promise<void> {
  _setSSR(true);
  const ssr = await renderToString(() => component());
  _setSSR(false);
  document.body.innerHTML = ssr;
}

function captureWarnings(fn: () => void): string[] {
  const warns: string[] = [];
  const original = console.warn;
  // oxlint-disable-next-line typescript/no-explicit-any -- test spy
  console.warn = (...args: any[]) => {
    warns.push(args.join(" "));
  };
  try {
    fn();
  } finally {
    console.warn = original;
  }
  return warns;
}

beforeEach(() => _setSSR(false));
afterEach(() => {
  _setSSR(true);
  document.body.innerHTML = "";
});

// ---------------------------------------------------------------------------
// Task 1-3: landed hydration lifecycle (state restore + events + reactive text)
// ---------------------------------------------------------------------------
describe("hydrateApp — event + reactive-text hydration", () => {
  it("attaches the click handler and updates reactive text after hydration", async () => {
    await renderAndMount(Counter);
    expect(document.body.textContent).toContain("Count: 0");

    hydrateApp(Counter);
    const button = document.body.querySelector("button");
    expect(button).not.toBeNull();
    button?.click();
    await Promise.resolve();
    expect(document.body.textContent).toContain("Count: 1");
  });

  it("does not replace server-rendered nodes (zero DOM churn)", async () => {
    await renderAndMount(Counter);
    const before = document.body.querySelector("button");
    hydrateApp(Counter);
    const after = document.body.querySelector("button");
    expect(after).toBe(before);
  });
});

// ---------------------------------------------------------------------------
// PRD-96: onDebouncedClick survives SSR then hydration
// ---------------------------------------------------------------------------
describe("hydrateApp — onDebouncedClick", () => {
  it("fires once after rapid clicks on a server-rendered button", async () => {
    const clicks: unknown[] = [];
    function Debounced(): Node {
      return h(
        "button",
        { onDebouncedClick: (_event: MouseEvent, el: Element) => clicks.push(el) },
        "go",
      ) as Node;
    }
    await renderAndMount(Debounced);
    hydrateApp(Debounced);
    const button = document.body.querySelector("button");
    button?.click();
    button?.click();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(clicks).toEqual([button]);
  });
});

// ---------------------------------------------------------------------------
// Task 3: low-level hydrate() reactive text reattachment
// ---------------------------------------------------------------------------
describe("hydrate() — reactive text reattachment", () => {
  it("swaps text between markers when the bound signal changes", () => {
    const host = document.createElement("div");
    host.innerHTML = `<div data-fast-hydratable="true"><!--fast:s1-->old<!--/fast--></div>`;
    let cb: ((v: unknown) => void) | null = null;
    const signal = {
      value: "old",
      subscribe: (fn: (v: unknown) => void) => {
        cb = fn;
      },
    };
    hydrate(host, { s1: signal });
    expect(cb).not.toBeNull();
    (cb as unknown as (v: unknown) => void)("new");
    expect(host.textContent).toContain("new");
    expect(host.textContent).not.toContain("old");
  });
});

// ---------------------------------------------------------------------------
// Task 4: hydration mismatch detection
// ---------------------------------------------------------------------------
describe("hydration mismatch detection", () => {
  it("warns when an expected interactive element is missing from server DOM", async () => {
    await renderAndMount(Counter);
    document.body.querySelector("button")?.remove();
    const warns = captureWarnings(() => hydrateApp(Counter));
    expect(warns.some((w) => w.includes("hydration mismatch"))).toBe(true);
  });

  it("self-heals a text mismatch and warns (dev)", () => {
    const host = document.createElement("div");
    host.innerHTML = `<div data-fast-hydratable="true"><!--fast:s1-->WRONG<!--/fast--></div>`;
    const warns = captureWarnings(() =>
      hydrate(host, { s1: { value: "RIGHT", subscribe: () => {} } }),
    );
    expect(host.textContent).toContain("RIGHT");
    expect(host.textContent).not.toContain("WRONG");
    expect(warns.some((w) => w.toLowerCase().includes("mismatch"))).toBe(true);
  });

  it("does not warn or patch when server text matches the signal value", () => {
    const host = document.createElement("div");
    host.innerHTML = `<div data-fast-hydratable="true"><!--fast:s1-->same<!--/fast--></div>`;
    const warns = captureWarnings(() =>
      hydrate(host, { s1: { value: "same", subscribe: () => {} } }),
    );
    expect(warns.length).toBe(0);
    expect(host.textContent).toContain("same");
  });
});

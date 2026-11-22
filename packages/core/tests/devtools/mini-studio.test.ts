// PRD-85 FR3: the mini studio in a dev page. It lives in one host element with a shadow root
// and reads what the bridge records in the same page.

import { useDom } from "../setup/dom";

useDom();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import type { ActionMessage, ErrorMessage, HmrMessage, PageMessage } from "../../src/devtools/live";
import { _noteServerFailure, _publishLocal, _resetLocalTap } from "../../src/devtools/local-tap";
import { startMiniStudio } from "../../src/devtools/mini/index";

const PAGE: PageMessage = {
  type: "page",
  navigation: false,
  at: 1,
  path: "/mini",
  route: "/mini",
  mode: "ssr",
  trace: "t-page",
  timings: { firstPaint: 40, hydrate: 3, jsBytes: 2048 },
  mismatches: [],
};

const ACTION: ActionMessage = {
  type: "action",
  id: 1,
  at: 1,
  ms: 41.5,
  event: { type: "click", tag: "button", src: "routes/mini/index.tsx:20", component: null },
  calls: [{ kind: "rpc", name: "a1b2", at: 2, ms: 20, status: 200, trace: "t-rpc" }],
  writes: [{ id: "s1", name: "visits", component: null, old: 0, new: 1, at: 30 }],
  patches: { count: 3, nodes: [] },
};

const TRACES: Record<string, unknown> = {
  "t-page": { id: "t-page", status: 200, durationMs: 8.4, attrs: {}, spans: [] },
  "t-rpc": {
    id: "t-rpc",
    status: 200,
    durationMs: 6,
    attrs: { fn: "server/trace.server.ts#addVisit" },
    spans: [{ kind: "sql", name: "INSERT", startMs: 1, durationMs: 1, attrs: { sql: "INSERT 1" } }],
  },
  "t-err": {
    id: "t-err",
    status: 500,
    durationMs: 2,
    attrs: { fn: "server/riffs.server.ts#boom", errorAt: "server/riffs.server.ts:18" },
    spans: [],
  },
};

let stop: (() => void) | null = null;
const nativeFetch = globalThis.fetch;
let requested: string[] = [];

function shadow(): ShadowRoot {
  const host = document.getElementById("__fast-mini-studio");
  if (host?.shadowRoot == null) throw new Error("no mini studio host");
  return host.shadowRoot;
}

function text(): string {
  return (shadow().textContent ?? "").replace(/\s+/g, " ");
}

function button(name: RegExp): HTMLButtonElement {
  const found = [...shadow().querySelectorAll("button")].find((b) =>
    name.test(b.getAttribute("aria-label") ?? b.textContent ?? ""),
  );
  if (found === undefined) throw new Error(`no button ${name}`);
  return found;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await Bun.sleep(0);
}

function key(code: string): void {
  window.dispatchEvent(new KeyboardEvent("keydown", { code, key: "ƒ", altKey: true }));
}

beforeEach(() => {
  document.body.innerHTML =
    '<main id="app"><button data-fast-src="routes/mini/index.tsx:20">go</button></main>';
  localStorage.clear();
  requested = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    requested.push(url);
    const id = url.split("/").pop() ?? "";
    if (url.includes("/api/traces/") && TRACES[id] !== undefined) return Response.json(TRACES[id]);
    if (url.endsWith("/api/open")) return Response.json({ editor: false });
    return new Response("Not Found", { status: 404 });
  }) as typeof fetch;
});

afterEach(() => {
  stop?.();
  stop = null;
  _resetLocalTap();
  globalThis.fetch = nativeFetch;
  document.body.innerHTML = "";
});

// ---------------------------------------------------------------------------
// Task 3: one host, a shadow root, nothing else in the app's DOM
// ---------------------------------------------------------------------------

describe("startMiniStudio(): mount", () => {
  it("adds one host element with an open shadow root and touches nothing else", () => {
    const before = document.body.innerHTML;
    stop = startMiniStudio({ mount: "/__studio" });
    const host = document.getElementById("__fast-mini-studio");
    expect(host).not.toBeNull();
    expect(host?.shadowRoot).not.toBeNull();
    expect(host?.children.length).toBe(0);
    expect(document.body.innerHTML.replace(host?.outerHTML ?? "", "")).toBe(before);
    stop();
    stop = null;
    expect(document.getElementById("__fast-mini-studio")).toBeNull();
  });

  it("shows the idle pill with the route, render mode and server time", async () => {
    stop = startMiniStudio({ mount: "/__studio" });
    _publishLocal([PAGE]);
    await settle();
    expect(text()).toContain("/mini");
    expect(text()).toContain("ssr");
    expect(text()).toContain("8.4 ms");
    expect(button(/open fast mini studio/i).tagName).toBe("BUTTON");
  });
});

// ---------------------------------------------------------------------------
// Task 3: the transient states
// ---------------------------------------------------------------------------

describe("startMiniStudio(): states", () => {
  it("after an interaction: the action, its bar and patches, then back to idle", async () => {
    stop = startMiniStudio({ mount: "/__studio", flashMs: 30 });
    _publishLocal([PAGE, ACTION]);
    await settle();
    expect(text()).toContain("addVisit");
    // Up to its last effect, the write at 30 ms.
    expect(text()).toContain("3 patches · 30 ms");
    expect(shadow().querySelector('[data-part="bar"]')).not.toBeNull();
    await Bun.sleep(60);
    expect(text()).not.toContain("3 patches");
  });

  it("a click on the action opens Last action with its chain, sql included", async () => {
    stop = startMiniStudio({ mount: "/__studio", flashMs: 5_000 });
    _publishLocal([PAGE, ACTION]);
    await settle();
    button(/open fast mini studio/i).click();
    await settle();
    const tab = button(/last action/i);
    expect(tab.getAttribute("aria-selected")).toBe("true");
    expect(text()).toContain("INSERT 1");
    expect(text()).toContain("visits");
    expect(text()).toContain("0 → 1");
  });

  it("HMR applied: the file swapped and the signals kept", async () => {
    stop = startMiniStudio({ mount: "/__studio" });
    const hmr: HmrMessage = {
      type: "hmr",
      at: 1,
      modules: ["/routes/mini/index.tsx"],
      swapped: 1,
      kept: 2,
    };
    _publishLocal([PAGE, hmr]);
    await settle();
    expect(text()).toContain("index.tsx swapped");
    expect(text()).toContain("2 signals kept");
  });

  it("a server error opens its card with status, message and file:line", async () => {
    stop = startMiniStudio({ mount: "/__studio" });
    const error: ErrorMessage = {
      type: "error",
      at: 1,
      kind: "rpc",
      name: "x9",
      status: 500,
      trace: "t-err",
      message: "the riff table is on fire",
    };
    _publishLocal([PAGE, error]);
    await settle();
    const card = shadow().querySelector('[role="alert"]');
    expect(card?.textContent).toContain("500");
    expect(card?.textContent).toContain("the riff table is on fire");
    expect(card?.textContent).toContain("server/riffs.server.ts:18");
    const see = [...shadow().querySelectorAll("a")].find((a) =>
      /see request/i.test(a.textContent ?? ""),
    );
    expect(see?.getAttribute("href")).toBe("/__studio#/requests/t-err");
    // The editor is not set here, so the button copies file:line.
    expect(button(/copy|open in editor/i).textContent).toMatch(/copy/i);
  });

  it("a 4xx answer does not open the card", async () => {
    stop = startMiniStudio({ mount: "/__studio" });
    _publishLocal([
      PAGE,
      { type: "error", at: 1, kind: "rpc", name: "x", status: 422, trace: null, message: "bad" },
    ]);
    await settle();
    expect(shadow().querySelector('[role="alert"]')).toBeNull();
  });

  it("a hydration mismatch: server and browser side by side, with its file:line", async () => {
    document.body.innerHTML =
      '<p data-fast-src="routes/mini/mismatch.tsx:9" data-fast-hydratable><!--fast:4-->browser<!--/fast--></p>';
    stop = startMiniStudio({ mount: "/__studio" });
    _publishLocal([
      {
        ...PAGE,
        mismatches: [
          '[fast] hydration mismatch (text 4): server "server" != client "browser" — patched',
        ],
      },
    ]);
    await settle();
    const card = shadow().querySelector('[data-part="mismatch"]');
    expect(card?.textContent).toContain('"server"');
    expect(card?.textContent).toContain('"browser"');
    expect(card?.textContent).toContain("routes/mini/mismatch.tsx:9");
  });
});

// ---------------------------------------------------------------------------
// Task 3: keys, X-ray and the error overlay hand-off
// ---------------------------------------------------------------------------

describe("startMiniStudio(): keys and hand-offs", () => {
  it("⌥F hides it in this browser, remembered, and brings it back", async () => {
    stop = startMiniStudio({ mount: "/__studio" });
    key("KeyF");
    expect(shadow().querySelector('[data-part="pill"]')).toBeNull();
    stop();
    stop = startMiniStudio({ mount: "/__studio" });
    expect(shadow().querySelector('[data-part="pill"]')).toBeNull();
    key("KeyF");
    expect(shadow().querySelector('[data-part="pill"]')).not.toBeNull();
  });

  it("⌥X toggles X-ray, shown with aria-pressed in the panel", async () => {
    stop = startMiniStudio({ mount: "/__studio" });
    button(/open fast mini studio/i).click();
    expect(button(/x-ray/i).getAttribute("aria-pressed")).toBe("false");
    key("KeyX");
    expect(button(/x-ray/i).getAttribute("aria-pressed")).toBe("true");
  });

  it("claims the rejection of a server call that just failed, so the overlay leaves it", async () => {
    stop = startMiniStudio({ mount: "/__studio" });
    const claim = (window as { __fastServerFailure?: (reason: unknown) => boolean })
      .__fastServerFailure;
    expect(claim?.(new Error("on fire"))).toBe(false);
    _noteServerFailure(Promise.resolve("on fire"));
    await settle();
    expect(claim?.(new Error("on fire"))).toBe(true);
    stop();
    stop = null;
    expect((window as { __fastServerFailure?: unknown }).__fastServerFailure).toBeUndefined();
  });

  it("hidden with ⌥F, leaves the rejection to the overlay", async () => {
    stop = startMiniStudio({ mount: "/__studio" });
    const claim = (window as { __fastServerFailure?: (reason: unknown) => boolean })
      .__fastServerFailure;
    key("KeyF");
    _noteServerFailure(Promise.resolve("on fire"));
    await settle();
    expect(claim?.(new Error("on fire"))).toBe(false);
  });

  it("hands a held rejection back to the overlay when it was not the failed call's", async () => {
    const shown: string[] = [];
    (window as { __fastShowError?: (title: string, message: string) => void }).__fastShowError = (
      title,
      message,
    ) => shown.push(`${title}: ${message}`);
    try {
      stop = startMiniStudio({ mount: "/__studio" });
      const claim = (window as { __fastServerFailure?: (reason: unknown) => boolean })
        .__fastServerFailure;
      let answer: (message: string | null) => void = () => {};
      _noteServerFailure(new Promise((done) => (answer = done)));
      expect(claim?.(new Error("a bug of the app's"))).toBe(true);
      answer("on fire");
      await settle();
      expect(shown).toEqual(["Unhandled rejection: a bug of the app's"]);
    } finally {
      delete (window as { __fastShowError?: unknown }).__fastShowError;
    }
  });
});

// ---------------------------------------------------------------------------
// Task 3: the panel's header, and never in a frame
// ---------------------------------------------------------------------------

describe("startMiniStudio(): header and frames", () => {
  it("open full Studio goes to the mount path, in a new tab", () => {
    stop = startMiniStudio({ mount: "/__studio" });
    button(/open fast mini studio/i).click();
    const link = shadow().querySelector('a[aria-label="Open full Studio"]');
    expect(link?.getAttribute("href")).toBe("/__studio");
    expect(link?.getAttribute("target")).toBe("_blank");
  });

  it("collapse closes the panel back to the pill, and focuses it", () => {
    stop = startMiniStudio({ mount: "/__studio" });
    button(/open fast mini studio/i).click();
    expect(shadow().querySelector('[data-part="panel"]')).not.toBeNull();
    button(/collapse/i).click();
    expect(shadow().querySelector('[data-part="panel"]')).toBeNull();
    const pill = shadow().querySelector('[data-part="pill"]');
    expect(pill).not.toBeNull();
    expect(shadow().activeElement).toBe(pill);
  });

  it("mounts nothing inside a frame", () => {
    const own = Object.getOwnPropertyDescriptor(window, "top");
    Object.defineProperty(window, "top", { value: {}, configurable: true });
    try {
      stop = startMiniStudio({ mount: "/__studio" });
      expect(document.getElementById("__fast-mini-studio")).toBeNull();
      expect((window as { __fastServerFailure?: unknown }).__fastServerFailure).toBeUndefined();
    } finally {
      if (own === undefined) delete (window as { top?: unknown }).top;
      else Object.defineProperty(window, "top", own);
    }
    expect(window.top).toBe(window);
  });
});

// ---------------------------------------------------------------------------
// PRD-160 task 3: the resolved mode, auto or declared, and why
// ---------------------------------------------------------------------------

describe("startMiniStudio(): resolved render modes", () => {
  const SPEED_ROW = {
    path: "/mini",
    renderMode: "ssr",
    source: "auto",
    label: "ssr (auto)",
    reason: 'Auto: reads cookie "theme".',
    at: "routes/mini/index.tsx:3",
    frozen: null,
    serverP50: 4,
    samples: 2,
    suggestion: null,
  };

  async function openSpeed(): Promise<void> {
    button(/open fast mini studio/i).click();
    await settle();
    button(/^speed$/i).click();
    await settle();
  }

  function withSpeed(row: Record<string, unknown>): void {
    const base = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/api/speed")) return Response.json({ pages: [row] });
      return base(input);
    }) as typeof fetch;
  }

  it("the pill says static (auto), ssr (declared) or resolving", async () => {
    stop = startMiniStudio({ mount: "/__studio" });
    _publishLocal([{ ...PAGE, mode: "static", modeSource: "auto" }]);
    await settle();
    expect(text()).toContain("static (auto)");
    _publishLocal([{ ...PAGE, mode: "ssr", modeSource: "declared" }]);
    await settle();
    expect(text()).toContain("ssr (declared)");
    _publishLocal([{ ...PAGE, mode: "ssr", modeSource: "resolving" }]);
    await settle();
    expect(text()).toContain("resolving");
    expect(text()).not.toContain("ssr (");
  });

  it("the Speed tab names the resolved mode with the reason and file:line, nothing to paste", async () => {
    withSpeed(SPEED_ROW);
    stop = startMiniStudio({ mount: "/__studio" });
    _publishLocal([{ ...PAGE, mode: "ssr", modeSource: "auto" }]);
    await settle();
    await openSpeed();
    expect(text()).toContain("ssr (auto)");
    expect(text()).toContain('Auto: reads cookie "theme".');
    expect(text()).toContain("routes/mini/index.tsx:3");
    expect(shadow().querySelector(".mode.suggested")).toBeNull();
  });

  it("the Speed tab warns about a frozen value", async () => {
    withSpeed({
      ...SPEED_ROW,
      renderMode: "static",
      label: "static (auto)",
      reason: "Auto: nothing on this page reads the request or loads data, so it is built once.",
      at: null,
      frozen: [{ what: "Date.now()", at: "routes/mini/index.tsx:5" }],
    });
    stop = startMiniStudio({ mount: "/__studio" });
    _publishLocal([{ ...PAGE, mode: "static", modeSource: "auto" }]);
    await settle();
    await openSpeed();
    expect(text()).toContain("static (auto)");
    expect(text()).toContain("Date.now() (routes/mini/index.tsx:5) frozen at build");
  });
});

// PRD-85 FR2: the browser half of the two-way bridge. What a dev page tells Studio about
// itself (page), each user event that changed something (action), hot updates (hmr) and
// failed server calls (error), batched to one send per frame.

import { useDom } from "../setup/dom";

useDom();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { createReactivityGraph } from "../../src/devtools/graph";
import { _resetLiveMarks } from "../../src/devtools/highlight";
import { createLiveRecorder, type LiveMessage, type LiveRecorder } from "../../src/devtools/live";
import {
  __fastDevName,
  _installDevtools,
  _resetDevtools,
} from "../../src/reactivity/devtools-hooks";
import { _setSSR } from "../../src/reactivity/env";
import { state } from "../../src/reactivity/state";
import { _routes, registerRoutes } from "../../src/router/routes";
import { rpcClient } from "../../src/rpc/client";

type Fetch = typeof fetch;

let sent: LiveMessage[][] = [];
let frames: (() => void)[] = [];
let recorder: LiveRecorder | null = null;
let originalFetch: Fetch;

function start(): LiveRecorder {
  recorder = createLiveRecorder({
    send: (batch) => sent.push(batch),
    scheduleFrame: (cb) => frames.push(cb),
  });
  _installDevtools(recorder.wrapHooks(createReactivityGraph({ scheduleFlush: () => {} })));
  return recorder;
}

/** Runs `count` animation frames, letting promise callbacks and mutation records land first. */
async function runFrames(count = 1): Promise<void> {
  for (let i = 0; i < count; i++) {
    await Bun.sleep(0);
    const due = frames.splice(0);
    for (const frame of due) frame();
  }
}

/** happy-dom's own URL setter: history can only change a URL within the document's origin. */
function setUrl(url: string): void {
  (window as unknown as { happyDOM: { setURL(next: string): void } }).happyDOM.setURL(url);
}

function messages(): LiveMessage[] {
  return sent.flat();
}

function ofType<T extends LiveMessage["type"]>(type: T): Extract<LiveMessage, { type: T }>[] {
  return messages().filter((m): m is Extract<LiveMessage, { type: T }> => m.type === type);
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function traced(body: unknown, status: number, trace: string): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "X-Fast-Trace": trace },
  });
}

function counterButton(): { button: HTMLButtonElement; label: HTMLSpanElement } {
  document.body.innerHTML = `
    <main data-fast-src="routes/index.tsx:3" data-fast-c="routes/index.tsx#Counter">
      <button data-fast-src="routes/index.tsx:4">add</button>
      <span data-fast-src="routes/index.tsx:5">0</span>
    </main>`;
  return {
    button: document.querySelector("button") as HTMLButtonElement,
    label: document.querySelector("span") as HTMLSpanElement,
  };
}

beforeEach(() => {
  _setSSR(false);
  sent = [];
  frames = [];
  originalFetch = globalThis.fetch;
  document.head.innerHTML = "";
  document.body.innerHTML = "";
});

afterEach(() => {
  recorder?.stop();
  recorder = null;
  globalThis.fetch = originalFetch;
  _resetDevtools();
  _resetLiveMarks();
  _setSSR(true);
});

// ---------------------------------------------------------------------------
// Task 2: page, hmr and batching
// ---------------------------------------------------------------------------

describe("createLiveRecorder(): page", () => {
  it("sends the route, mode, document trace, hydrate time and mismatches once hydrated", async () => {
    document.head.innerHTML =
      '<meta name="fast-trace" content="trace-1" data-route="/todos/:id" data-mode="ssr">';
    start();
    console.warn('[fast] hydration mismatch (text t1): server "a" != client "b" - patched');
    console.warn("unrelated warning");
    window.dispatchEvent(new CustomEvent("fast:hydrated", { detail: 12.5 }));
    await runFrames();
    const [page] = ofType("page");
    expect(page).toMatchObject({
      type: "page",
      navigation: false,
      path: location.pathname,
      route: "/todos/:id",
      mode: "ssr",
      trace: "trace-1",
      timings: { hydrate: 12.5 },
    });
    expect(page?.mismatches).toEqual([
      '[fast] hydration mismatch (text t1): server "a" != client "b" - patched',
    ]);
    expect(typeof page?.timings.jsBytes === "number" || page?.timings.jsBytes === null).toBe(true);
  });

  it("without the meta tag: trace, route and mode are null", async () => {
    start();
    window.dispatchEvent(new CustomEvent("fast:hydrated", { detail: 1 }));
    await runFrames();
    expect(ofType("page")[0]).toMatchObject({ trace: null, route: null, mode: null });
  });
});

describe("createLiveRecorder(): page on client navigation", () => {
  beforeEach(() => {
    _routes.length = 0;
    registerRoutes([
      { path: "/", page: () => "home" },
      { path: "/todos/:id", page: () => "todo" },
    ]);
    setUrl("http://localhost/");
  });

  afterEach(() => {
    _routes.length = 0;
  });

  it("re-sends page with the route, mode and trace of the navigation's own request", async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ data: {} }), {
        headers: {
          "content-type": "application/json",
          "X-Fast-Trace": "nav-trace-9",
          "X-Fast-Route": "/todos/:id",
          "X-Fast-Render-Mode": "isr",
        },
      })) as unknown as Fetch;
    start();
    const { button } = counterButton();
    button.addEventListener("click", () => {
      void fetch("/__fast/data/todos/7").then(() => history.pushState(null, "", "/todos/7"));
    });
    button.click();
    await runFrames(6);
    const pages = ofType("page");
    expect(pages).toHaveLength(1);
    expect(pages[0]).toMatchObject({
      navigation: true,
      path: "/todos/7",
      route: "/todos/:id",
      mode: "isr",
      trace: "nav-trace-9",
      timings: { firstPaint: null, hydrate: null, jsBytes: null },
      mismatches: [],
    });
  });

  it("waits for a navigation request that is still on its way", async () => {
    let answer: (response: Response) => void = () => {};
    globalThis.fetch = (() =>
      new Promise<Response>((resolve) => {
        answer = resolve;
      })) as unknown as Fetch;
    start();
    history.pushState(null, "", "/todos/8");
    void fetch("/__fast/nav/todos/8");
    await runFrames(4);
    expect(ofType("page")).toEqual([]);
    answer(
      new Response("{}", { headers: { "X-Fast-Trace": "late-1", "X-Fast-Render-Mode": "ssr" } }),
    );
    await runFrames(3);
    expect(ofType("page")[0]).toMatchObject({ path: "/todos/8", trace: "late-1", mode: "ssr" });
  });

  it("a navigation with no server request names the route from the client router", async () => {
    start();
    history.pushState(null, "", "/todos/3?tab=2");
    await runFrames(4);
    expect(ofType("page")[0]).toMatchObject({
      path: "/todos/3?tab=2",
      route: "/todos/:id",
      mode: null,
      trace: null,
    });
  });

  it("replaceState to the same path, and the back button, behave", async () => {
    start();
    history.replaceState({ scroll: 1 }, "", "/");
    await runFrames(3);
    expect(ofType("page")).toEqual([]);
    history.pushState(null, "", "/todos/1");
    await runFrames(3);
    history.replaceState(null, "", "/");
    window.dispatchEvent(new PopStateEvent("popstate"));
    await runFrames(3);
    expect(ofType("page").map((p) => p.path)).toEqual(["/todos/1", "/"]);
  });
});

describe("createLiveRecorder(): hmr", () => {
  it("reports the swapped modules and how many signals kept their value", async () => {
    start();
    window.dispatchEvent(
      new CustomEvent("fast:hmr", {
        detail: { modules: ["routes/index.tsx"], swapped: 1, kept: 3 },
      }),
    );
    await runFrames();
    expect(ofType("hmr")[0]).toMatchObject({
      type: "hmr",
      modules: ["routes/index.tsx"],
      swapped: 1,
      kept: 3,
    });
  });
});

describe("createLiveRecorder(): batching", () => {
  it("sends nothing until a frame, then everything queued in one send", async () => {
    const live = start();
    for (let i = 0; i < 3; i++) {
      window.dispatchEvent(
        new CustomEvent("fast:hmr", { detail: { modules: [`m${i}.tsx`], swapped: 1, kept: 0 } }),
      );
    }
    live.enqueue({ type: "hmr", at: 0, modules: ["direct.tsx"], swapped: 0, kept: 0 });
    expect(sent).toEqual([]);
    await runFrames();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toHaveLength(4);
    await runFrames();
    expect(sent).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Task 2: actions
// ---------------------------------------------------------------------------

describe("createLiveRecorder(): action", () => {
  it("joins the event, the signals written with old and new values, and the DOM patched", async () => {
    start();
    const { button, label } = counterButton();
    __fastDevName("count", "routes/index.tsx#Counter");
    const count = state(0);
    button.addEventListener("click", () => {
      count.value = 1;
      label.textContent = String(count.value);
    });
    button.click();
    await runFrames(3);
    const [action] = ofType("action");
    expect(action).toBeDefined();
    expect(action?.event).toEqual({
      type: "click",
      tag: "button",
      src: "routes/index.tsx:4",
      component: "routes/index.tsx#Counter",
    });
    expect(action?.writes).toHaveLength(1);
    expect(action?.writes[0]).toMatchObject({
      name: "count",
      component: "routes/index.tsx#Counter",
      old: 0,
      new: 1,
    });
    expect(action?.writes[0]?.at).toBeGreaterThanOrEqual(0);
    expect(action?.patches.count).toBeGreaterThan(0);
    expect(action?.patches.nodes.map((n) => n.src)).toContain("routes/index.tsx:5");
    expect(action?.patches.nodes[0]?.component).toBe("routes/index.tsx#Counter");
  });

  it("an event that changes nothing sends no action", async () => {
    start();
    const { button } = counterButton();
    button.click();
    await runFrames(3);
    expect(ofType("action")).toEqual([]);
  });

  it("joins an rpc call to its X-Fast-Trace id, and stays open until the call settles", async () => {
    const answer = deferred<Response>();
    const seen: string[] = [];
    globalThis.fetch = ((input: RequestInfo | URL) => {
      seen.push(String(input));
      return answer.promise;
    }) as Fetch;
    start();
    const { button, label } = counterButton();
    const saved = state("");
    const save = rpcClient("routes/todos.server.ts#save");
    button.addEventListener("click", () => {
      void save("milk").then((value) => {
        saved.value = String(value);
        label.textContent = saved.value;
      });
    });
    button.click();
    await runFrames(4);
    expect(ofType("action")).toEqual([]);
    answer.resolve(traced({ ok: true, value: "done" }, 200, "rpc-trace-7"));
    await runFrames(4);
    expect(seen).toEqual(["/__fast/rpc"]);
    const [action] = ofType("action");
    expect(action?.calls).toHaveLength(1);
    expect(action?.calls[0]).toMatchObject({
      kind: "rpc",
      name: "routes/todos.server.ts#save",
      status: 200,
      trace: "rpc-trace-7",
    });
    expect(action?.writes[0]).toMatchObject({ old: "", new: "done" });
    expect((action?.writes[0]?.at ?? 0) >= (action?.calls[0]?.at ?? 0)).toBe(true);
  });

  it("names a navigation call by its page path", async () => {
    globalThis.fetch = (async () => traced({ html: "" }, 200, "nav-trace-1")) as unknown as Fetch;
    start();
    const { button } = counterButton();
    button.addEventListener("click", () => {
      void fetch("/__fast/nav/about?tab=2");
    });
    button.click();
    await runFrames(4);
    expect(ofType("action")[0]?.calls[0]).toMatchObject({
      kind: "nav",
      name: "/about?tab=2",
      trace: "nav-trace-1",
    });
  });
});

// ---------------------------------------------------------------------------
// Task 2: errors
// ---------------------------------------------------------------------------

describe("createLiveRecorder(): error", () => {
  it("reports a failed rpc call with its status, trace id and message", async () => {
    globalThis.fetch = (async () =>
      traced({ ok: false, error: "boom" }, 500, "err-trace-3")) as unknown as Fetch;
    start();
    const call = rpcClient("routes/todos.server.ts#remove");
    await expect(call(1)).rejects.toThrow("boom");
    await runFrames();
    expect(ofType("error")[0]).toMatchObject({
      type: "error",
      kind: "rpc",
      name: "routes/todos.server.ts#remove",
      status: 500,
      trace: "err-trace-3",
      message: "boom",
    });
  });

  it("a network failure is an error with status 0 and no trace", async () => {
    globalThis.fetch = (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as Fetch;
    start();
    await expect(fetch("/__fast/data/todos")).rejects.toThrow();
    await runFrames();
    expect(ofType("error")[0]).toMatchObject({
      kind: "nav",
      name: "/todos",
      status: 0,
      trace: null,
    });
  });

  it("leaves other fetches alone", async () => {
    globalThis.fetch = (async () => traced({}, 500, "x")) as unknown as Fetch;
    start();
    await fetch("/api/things");
    await runFrames();
    expect(messages()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Task 2: Studio's highlight and select
// ---------------------------------------------------------------------------

describe("createLiveRecorder(): highlight and select", () => {
  it("outlines the element a command names, without counting it as a patch", async () => {
    const live = start();
    const { button, label } = counterButton();
    const count = state(0);
    button.addEventListener("click", () => {
      count.value = 1;
      live.command({ type: "highlight", target: { src: "routes/index.tsx:5" } });
    });
    button.click();
    await runFrames(3);
    expect(label.style.outline).not.toBe("");
    expect(ofType("action")[0]?.patches.count).toBe(0);
    live.command({ type: "select", target: { component: "routes/index.tsx#Counter" } });
    expect((document.querySelector("main") as HTMLElement).style.outline).not.toBe("");
    live.command({ type: "highlight", target: null });
    expect(label.style.outline).toBe("");
  });

  it("ignores a malformed command", () => {
    const live = start();
    const { label } = counterButton();
    for (const bad of [
      { type: "highlight", target: { src: 5 } },
      { type: "highlight", target: {} },
      { type: "remove", target: { src: "routes/index.tsx:5" } },
      { type: "select", target: { src: "a\nb" } },
      "highlight",
    ]) {
      live.command(bad);
    }
    expect(label.style.outline).toBe("");
  });
});

// ---------------------------------------------------------------------------
// Task 3: the signals the mini studio lists
// ---------------------------------------------------------------------------

describe("createLiveRecorder(): signals", () => {
  it("lists each state with its kind, name, component and current value", () => {
    start();
    __fastDevName("count", "routes/index.tsx#Counter");
    const count = state(1);
    count.value = 4;
    const listed = recorder?.signals().find((node) => node.name === "count");
    expect(listed).toEqual({
      id: listed?.id ?? "",
      type: "state",
      name: "count",
      component: "routes/index.tsx#Counter",
      value: 4,
    });
  });
});

describe("createLiveRecorder(): stop", () => {
  it("puts fetch and console.warn back", () => {
    const fetchBefore = globalThis.fetch;
    const warnBefore = console.warn;
    const live = start();
    expect(globalThis.fetch).not.toBe(fetchBefore);
    live.stop();
    recorder = null;
    expect(globalThis.fetch).toBe(fetchBefore);
    expect(console.warn).toBe(warnBefore);
  });
});

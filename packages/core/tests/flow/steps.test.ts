import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";

import { Match, Switch } from "../../src/dom/control-flow";
import { h } from "../../src/dom/h";
import type { FlowPage } from "../../src/flow";
import { _resetFlowHandles, createFlowHandle, type FlowHandle } from "../../src/flow/handle";
import { FINISHED_ELSEWHERE_NOTICE } from "../../src/flow/payload-key";
import { compute } from "../../src/reactivity/compute";
import { _setSSR } from "../../src/reactivity/env";

// PRD-150 task 4 (FR7, U15): on a step change the page follows the run: a final state's
// redirect, the step's own URL with urls: true, its title, focus on its heading and a polite
// announcement. Never on first render. run.Screen renders the step's screen.

let answers: FlowPage[];
const realFetch = globalThis.fetch;

function payload(over: Partial<FlowPage> = {}): FlowPage {
  return {
    state: "identify",
    view: null,
    errors: {},
    rev: 1,
    started: 1,
    id: null,
    cooldowns: {},
    timers: [],
    now: Date.now(),
    events: ["submit"],
    title: null,
    redirect: null,
    ...over,
  };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 30; i++) await Promise.resolve();
}

let headers: Headers[];

beforeEach(() => {
  _setSSR(false);
  _resetFlowHandles();
  answers = [];
  headers = [];
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    headers.push(new Headers(init?.headers));
    const next = answers.shift() ?? payload();
    return new Response(JSON.stringify({ applied: true, ...next }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  document.body.innerHTML = "";
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    "http://localhost/login",
  );
});

afterEach(() => {
  globalThis.fetch = realFetch;
  _resetFlowHandles();
  _setSSR(true);
});

function handle(over: Partial<FlowPage> = {}, screens = {}): FlowHandle {
  return createFlowHandle("login", payload(over), { live: true, screens });
}

function mountSteps(run: FlowHandle): HTMLElement {
  const root = document.createElement("div");
  document.body.appendChild(root);
  root.appendChild(
    Switch({
      on: compute(() => run.state),
      children: [
        Match({ is: "identify", children: () => h("h1", null, "Your email") }),
        Match({ is: "otp", children: () => h("div", null, h("h2", null, "Your code")) }),
      ],
    } as never),
  );
  return root;
}

function announced(): string {
  return document.getElementById("fast-step-announcer")?.textContent ?? "";
}

// ---------------------------------------------------------------------------
// Task 4: focus and announcement (U15)
// ---------------------------------------------------------------------------

describe("a step change: focus and announcement", () => {
  it("not on first render: focus stays where it was and nothing is announced", async () => {
    const run = handle();
    mountSteps(run);
    await Bun.sleep(80);
    expect(document.activeElement?.tagName).not.toBe("H1");
    expect(announced()).toBe("");
  });

  it("the new step's first heading takes focus (tabindex -1) and its text is announced", async () => {
    const run = handle();
    const root = mountSteps(run);
    answers.push(payload({ state: "otp", rev: 2 }));
    await run.send("submit");
    await settle();
    const heading = root.querySelector("h2") as HTMLElement;
    expect(document.activeElement).toBe(heading);
    expect(heading.getAttribute("tabindex")).toBe("-1");
    await Bun.sleep(80);
    expect(announced()).toBe("Your code");
    const region = document.getElementById("fast-step-announcer");
    expect(region?.getAttribute("aria-live")).toBe("polite");
  });

  it("a state's own title is announced instead, and becomes the document title", async () => {
    const run = handle();
    mountSteps(run);
    answers.push(payload({ state: "otp", rev: 2, title: "Enter your code" }));
    await run.send("submit");
    await settle();
    await Bun.sleep(80);
    expect(announced()).toBe("Enter your code");
    expect(document.title).toBe("Enter your code");
  });

  it("with prefers-reduced-motion the heading is scrolled to without smooth motion", async () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) =>
      ({ matches: query.includes("reduce"), media: query }) as MediaQueryList) as typeof matchMedia;
    const scrolls: unknown[] = [];
    // Spied on its owner: restoring a spy on HTMLElement.prototype leaves an own copy
    // there that shadows any later Element.prototype spy in the same process.
    const spy = spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (
      options?: unknown,
    ) {
      scrolls.push(options);
    });
    try {
      const run = handle();
      mountSteps(run);
      answers.push(payload({ state: "otp", rev: 2 }));
      await run.send("submit");
      await settle();
      expect(scrolls).toEqual([{ block: "nearest", behavior: "auto" }]);
    } finally {
      spy.mockRestore();
      window.matchMedia = original;
    }
  });
});

// ---------------------------------------------------------------------------
// Task 4: redirect on a final state
// ---------------------------------------------------------------------------

describe("redirect on a final state", () => {
  it("the page goes there when the run reaches it", async () => {
    const assign = spyOn(window.location, "assign").mockImplementation(() => undefined);
    try {
      const run = handle();
      answers.push(payload({ state: "done", rev: 2, redirect: "/app", events: [] }));
      await run.send("submit");
      expect(assign).toHaveBeenCalledWith("/app");
    } finally {
      assign.mockRestore();
    }
  });

  it("not when the page opens on that state", () => {
    const assign = spyOn(window.location, "assign").mockImplementation(() => undefined);
    try {
      handle({ state: "done", redirect: "/app" });
      expect(assign).not.toHaveBeenCalled();
    } finally {
      assign.mockRestore();
    }
  });
});

// ---------------------------------------------------------------------------
// Task 4: urls
// ---------------------------------------------------------------------------

describe("urls: true on the client", () => {
  it("a step change pushes the step's path; Back onto an old step's path shows the current one", async () => {
    history.replaceState(null, "", "/login/identify?x=1");
    const before = history.length;
    const run = handle({ urlBase: "/login" });
    answers.push(payload({ state: "otp", rev: 2 }));
    await run.send("submit");
    await settle();
    expect(location.pathname).toBe("/login/otp");
    expect(location.search).toBe("?x=1");
    expect(history.length).toBe(before + 1);

    // Back: the browser shows the old entry's URL, the run is still on otp.
    history.replaceState(null, "", "/login/identify?x=1");
    window.dispatchEvent(new PopStateEvent("popstate"));
    await settle();
    expect(location.pathname).toBe("/login/otp");
    expect(run.state).toBe("otp");
  });

  it("without urls the URL stays", async () => {
    const run = handle();
    answers.push(payload({ state: "otp", rev: 2 }));
    await run.send("submit");
    await settle();
    expect(location.pathname).toBe("/login");
  });

  it("each event names the page it was sent from, for the links its step makes", async () => {
    history.replaceState(null, "", "/login/identify?x=1");
    const run = handle();
    await run.send("submit");
    expect(headers[0]?.get("x-fast-page")).toBe("/login/identify?x=1");
  });
});

// ---------------------------------------------------------------------------
// Task 4: run.Screen
// ---------------------------------------------------------------------------

describe("run.Screen", () => {
  it("renders the current state's screen with { run }, swaps it on a step change, and moves focus", async () => {
    const seen: unknown[] = [];
    const Identify = (props: { run: FlowHandle }): Node => {
      seen.push(props.run);
      return h("h1", null, "Who are you?");
    };
    const Otp = (): Node => h("h1", null, "Code please");
    const run = handle({}, { identify: Identify, otp: Otp });
    const root = document.createElement("div");
    document.body.appendChild(root);
    root.appendChild(run.Screen());
    expect(root.textContent).toBe("Who are you?");
    expect(seen[0]).toBe(run);
    answers.push(payload({ state: "otp", rev: 2 }));
    await run.send("submit");
    await settle();
    expect(root.textContent).toBe("Code please");
    expect(document.activeElement?.textContent).toBe("Code please");
  });

  it("a state without a screen renders nothing", async () => {
    const run = handle({ state: "done" }, { identify: () => h("h1", null, "x") });
    const root = document.createElement("div");
    root.appendChild(run.Screen());
    expect(root.textContent).toBe("");
  });
});

// ---------------------------------------------------------------------------
// Task 4: a link finished the run elsewhere
// ---------------------------------------------------------------------------

describe("a push saying the run finished on another device", () => {
  it("sets the notice with the first step", () => {
    const sources: { listeners: Map<string, (event: MessageEvent) => void> }[] = [];
    (globalThis as unknown as { EventSource: unknown }).EventSource = function (): unknown {
      const source = {
        listeners: new Map<string, (event: MessageEvent) => void>(),
        readyState: 1,
        onerror: null,
        addEventListener(type: string, listener: (event: MessageEvent) => void) {
          source.listeners.set(type, listener);
        },
        close() {},
      };
      sources.push(source);
      return source;
    };
    try {
      const run = handle({ state: "otp", rev: 2 });
      const { errors: _errors, ...push } = payload({
        state: "identify",
        rev: 3,
        notice: FINISHED_ELSEWHERE_NOTICE,
      });
      sources[0]?.listeners.get("flow")?.(new MessageEvent("flow", { data: JSON.stringify(push) }));
      expect(run.state).toBe("identify");
      expect(run.notice).toBe(FINISHED_ELSEWHERE_NOTICE);
    } finally {
      delete (globalThis as unknown as { EventSource?: unknown }).EventSource;
    }
  });
});

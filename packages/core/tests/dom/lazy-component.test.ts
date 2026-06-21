import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import type { FastComponent } from "../../src/dom/h";
import { Lazy } from "../../src/dom/lazy-component";
import { lazy } from "../../src/lazy";
import { _setSSR } from "../../src/reactivity/env";

// ---------------------------------------------------------------------------
// Task 2: <Lazy> — loading state, success swap, error handling
// ---------------------------------------------------------------------------
describe("Lazy() — loading state", () => {
  beforeEach(() => _setSSR(false));
  afterEach(() => _setSSR(true));

  it("renders the fallback node initially while loading", () => {
    const fallback = document.createElement("span");
    fallback.textContent = "loading…";

    const loader = () =>
      new Promise<{ default: FastComponent }>(() => {
        /* never resolves */
      });
    const desc = lazy(loader);

    const container = document.createElement("div");
    document.body.appendChild(container);
    container.appendChild(Lazy({ component: desc, fallback }));

    expect(container.querySelector("span")?.textContent).toBe("loading…");
    container.remove();
  });

  it("swaps fallback for the loaded component on resolution", async () => {
    const fallback = document.createElement("span");
    fallback.textContent = "loading…";

    const Loaded: FastComponent = () => {
      const el = document.createElement("p");
      el.textContent = "loaded!";
      return el;
    };

    let resolve!: (mod: { default: FastComponent }) => void;
    const loader = () =>
      new Promise<{ default: FastComponent }>((res) => {
        resolve = res;
      });
    const desc = lazy(loader);

    const container = document.createElement("div");
    document.body.appendChild(container);
    container.appendChild(Lazy({ component: desc, fallback }));

    // Initially shows fallback
    expect(container.querySelector("span")).not.toBeNull();
    expect(container.querySelector("p")).toBeNull();

    // Resolve the import
    resolve({ default: Loaded });
    await Promise.resolve();
    await Promise.resolve();

    // Fallback gone, loaded component present
    expect(container.querySelector("span")).toBeNull();
    expect(container.querySelector("p")?.textContent).toBe("loaded!");
    container.remove();
  });

  it("renders an error marker on loader rejection", async () => {
    const fallback = document.createElement("span");

    let reject!: (err: Error) => void;
    const loader = () =>
      new Promise<{ default: FastComponent }>((_res, rej) => {
        reject = rej;
      });
    const desc = lazy(loader);

    const container = document.createElement("div");
    document.body.appendChild(container);
    container.appendChild(Lazy({ component: desc, fallback }));

    reject(new Error("chunk not found"));
    await Promise.resolve();
    await Promise.resolve();

    // Fallback removed; an error comment node is inserted
    expect(container.querySelector("span")).toBeNull();
    const comments = Array.from(container.childNodes).filter(
      (n) => n.nodeType === Node.COMMENT_NODE,
    );
    const errComment = comments.find((n) => n.nodeValue?.startsWith("lazy-error:"));
    expect(errComment).not.toBeUndefined();
    container.remove();
  });

  it("renders nothing (no fallback) while loading when fallback is omitted", () => {
    const loader = () => new Promise<{ default: FastComponent }>(() => {});
    const desc = lazy(loader);

    const container = document.createElement("div");
    document.body.appendChild(container);
    container.appendChild(Lazy({ component: desc }));

    // Only anchor comments, no visible content
    const elements = Array.from(container.children);
    expect(elements).toHaveLength(0);
    container.remove();
  });

  it("passes through extra props to the loaded component", async () => {
    const received: Record<string, unknown> = {};

    const Loaded: FastComponent<{ label: string }> = (props) => {
      Object.assign(received, props);
      return document.createElement("div");
    };

    let resolve!: (mod: { default: FastComponent }) => void;
    const loader = () =>
      new Promise<{ default: FastComponent }>((res) => {
        resolve = res;
      });
    const desc = lazy(loader);

    const container = document.createElement("div");
    document.body.appendChild(container);
    container.appendChild(Lazy({ component: desc, label: "hello" }));

    resolve({ default: Loaded as FastComponent });
    await Promise.resolve();
    await Promise.resolve();

    expect(received.label).toBe("hello");
    container.remove();
  });
});

// ---------------------------------------------------------------------------
// SSR mode — Lazy returns fallback synchronously without touching document
// ---------------------------------------------------------------------------
describe("Lazy() — SSR mode", () => {
  it("returns the fallback node when isSSR is true", () => {
    _setSSR(true);
    const fallback = document.createElement("span");
    const desc = lazy(() =>
      Promise.resolve({ default: (() => document.createTextNode("")) as FastComponent }),
    );
    const result = Lazy({ component: desc, fallback });
    expect(result).toBe(fallback);
    _setSSR(false);
  });

  it("returns null when no fallback is supplied in SSR mode", () => {
    _setSSR(true);
    const desc = lazy(() =>
      Promise.resolve({ default: (() => document.createTextNode("")) as FastComponent }),
    );
    const result = Lazy({ component: desc });
    expect(result).toBeNull();
    _setSSR(false);
  });
});

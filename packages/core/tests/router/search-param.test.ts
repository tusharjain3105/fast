import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it, jest, spyOn } from "bun:test";

import {
  _reinitUrlStore,
  batch,
  compute,
  navigate,
  renderToString,
  type SearchParam,
  searchParam,
  setActivePattern,
  store,
  url,
} from "@fast/core";

import { initRouter } from "../../src/client";
import { fireUnmountLifecycles } from "../../src/dom/events";
import { h } from "../../src/dom/h";
import { _setSSR } from "../../src/reactivity/env";
import {
  _resetServerWriteWarnings,
  _setServerWriteWarning,
} from "../../src/reactivity/server-writes";
import { _flushShallowHistory, _routeKey } from "../../src/router/url";
import { runWithServerUrl } from "../../src/ssr/server-url";

function at(href: string): void {
  if (window.location.origin !== "http://localhost") window.location.href = "http://localhost/";
  window.history.replaceState(null, "", href);
  _reinitUrlStore();
}

/** Runs the history update a write owes now, rather than when its throttle ends. */
async function tick(): Promise<void> {
  await Promise.resolve();
  _flushShallowHistory();
  await Promise.resolve();
}

function search(): string {
  return window.location.search;
}

// ---------------------------------------------------------------------------
// Task 1: searchParam(name) reads and writes one query key as state
// ---------------------------------------------------------------------------

describe("searchParam(): reading", () => {
  beforeEach(() => {
    _setSSR(false);
    setActivePattern("");
  });
  afterEach(() => _setSSR(true));

  it("reads the key from the current URL: null when absent", () => {
    at("http://localhost/list?q=shoes");
    expect(searchParam("q").value).toBe("shoes");
    expect(searchParam("missing").value).toBe(null);
  });

  it("a default replaces an absent key and types the value", () => {
    at("http://localhost/list");
    const page = searchParam("page", { default: 1, parse: Number });
    expect(page.value).toBe(1);
    at("http://localhost/list?page=3");
    expect(searchParam("page", { default: 1, parse: Number }).value).toBe(3);
  });

  it("a number, boolean or string default parses without a parse option", () => {
    at("http://localhost/list?page=4&open=true&sort=name");
    expect(searchParam("page", { default: 1 }).value).toBe(4);
    expect(searchParam("open", { default: false }).value).toBe(true);
    expect(searchParam("sort", { default: "date" }).value).toBe("name");
  });

  it("a value that does not parse reads as the default", () => {
    at("http://localhost/list?page=abc");
    expect(searchParam("page", { default: 1 }).value).toBe(1);
    const throwing = searchParam("page", {
      default: "x",
      parse: () => {
        throw new Error("bad");
      },
    });
    expect(throwing.value).toBe("x");
  });

  it("follows the url: a reader re-runs when the key changes", () => {
    at("http://localhost/list?q=a");
    const q = searchParam("q");
    const seen: (string | null)[] = [];
    const reader = compute(() => q.value);
    reader.subscribe((v) => seen.push(v));
    window.history.replaceState(null, "", "http://localhost/list?q=b");
    window.dispatchEvent(new Event("popstate"));
    expect(seen).toEqual(["b"]);
  });

  it("peek() reads without tracking and subscribe() reports changes", async () => {
    at("http://localhost/list");
    const q = searchParam("q");
    const seen: (string | null)[] = [];
    const stop = q.subscribe((v) => seen.push(v));
    q.value = "x";
    expect(q.peek()).toBe("x");
    stop();
    q.value = "y";
    expect(seen).toEqual(["x"]);
    await tick();
  });
});

describe("searchParam(): writing", () => {
  beforeEach(() => {
    _setSSR(false);
    setActivePattern("");
  });
  afterEach(() => _setSSR(true));

  it("a write updates the value, url.query and the address bar with replace", async () => {
    at("http://localhost/list");
    const before = window.history.length;
    const q = searchParam("q");
    q.value = "shoes";
    expect(q.value).toBe("shoes");
    expect(url.query.q).toBe("shoes");
    await tick();
    expect(search()).toBe("?q=shoes");
    expect(window.history.length).toBe(before);
  });

  it("a write is not a navigation: url.pending stays false", async () => {
    at("http://localhost/list");
    const q = searchParam("q");
    q.value = "x";
    expect(url.pending).toBe(false);
    await tick();
    expect(url.pending).toBe(false);
  });

  it("a value equal to its default is removed from the URL", async () => {
    at("http://localhost/list?page=2");
    const page = searchParam("page", { default: 1 });
    page.value = 1;
    expect(page.value).toBe(1);
    await tick();
    expect(search()).toBe("");
  });

  it("NaN never reaches the URL: it removes the key and reads as the default", async () => {
    at("http://localhost/list?page=3");
    const page = searchParam("page", { default: 1 });
    page.value = Number.NaN;
    expect(page.value).toBe(1);
    await tick();
    expect(search()).toBe("");
    const loose = searchParam("n", { parse: Number });
    loose.value = Number.NaN;
    await tick();
    expect(search()).toBe("");
  });

  it("null removes the key", async () => {
    at("http://localhost/list?q=a");
    const q = searchParam("q");
    q.value = null;
    await tick();
    expect(search()).toBe("");
    expect(q.value).toBe(null);
  });

  it("serialize writes a custom form, and parse reads it back", async () => {
    at("http://localhost/list");
    const day = searchParam("day", {
      default: new Date(Date.UTC(2026, 0, 1)),
      parse: (raw) => new Date(`${raw}T00:00:00Z`),
      serialize: (d) => d.toISOString().slice(0, 10),
    });
    day.value = new Date(Date.UTC(2026, 4, 9));
    await tick();
    expect(search()).toBe("?day=2026-05-09");
    expect(day.value.toISOString()).toBe("2026-05-09T00:00:00.000Z");
    // Equal by serialize, so it counts as the default.
    day.value = new Date(Date.UTC(2026, 0, 1, 12));
    await tick();
    expect(search()).toBe("");
  });

  it("keeps other keys, their order and the hash", async () => {
    at("http://localhost/list?a=1&q=old&b=2#top");
    const q = searchParam("q");
    q.value = "new";
    await tick();
    expect(window.location.search).toBe("?a=1&q=new&b=2");
    expect(window.location.hash).toBe("#top");
  });

  it("writing the same value changes nothing", async () => {
    at("http://localhost/list?q=a");
    const replace = spyOn(window.history, "replaceState");
    const q = searchParam("q");
    q.value = "a";
    await tick();
    expect(replace).not.toHaveBeenCalled();
    replace.mockRestore();
  });

  it("two searchParam()s for one key share the value", async () => {
    at("http://localhost/list");
    const one = searchParam("q");
    const two = searchParam("q");
    one.value = "x";
    expect(two.value).toBe("x");
    await tick();
  });
});

describe("searchParam(): on the server", () => {
  beforeEach(() => {
    _resetServerWriteWarnings();
  });
  afterEach(() => _setServerWriteWarning(false));

  it("SSR mode: reads the request's query", async () => {
    _setSSR(true);
    const page = searchParam("page", { default: 1 });
    const read = await runWithServerUrl(
      new Request("http://localhost/list?page=7&q=hat"),
      "/list",
      async () => [page.value, searchParam("q").value],
    );
    expect(read).toEqual([7, "hat"]);
  });

  it("SSR mode: a write is ignored with the server-write warning", async () => {
    _setSSR(true);
    _setServerWriteWarning(true);
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    const q = searchParam("q");
    const read = await runWithServerUrl(
      new Request("http://localhost/list?q=hat"),
      "/list",
      async () => {
        q.value = "boots";
        return q.value;
      },
    );
    expect(read).toBe("hat");
    expect(warn.mock.calls.some((c) => String(c[0]).includes("written on the server"))).toBe(true);
    warn.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// Task 2: searchParam.array, history push, batched writes
// ---------------------------------------------------------------------------

describe("searchParam.array(): repeated keys", () => {
  beforeEach(() => {
    _setSSR(false);
    setActivePattern("");
  });
  afterEach(() => _setSSR(true));

  it("reads every value of a repeated key, empty when absent", () => {
    at("http://localhost/list?tag=a&x=1&tag=b");
    expect(searchParam.array("tag").value).toEqual(["a", "b"]);
    expect(searchParam.array("none").value).toEqual([]);
  });

  it("writes one key per value where the key stood, and [] removes them", async () => {
    at("http://localhost/list?x=1&tag=a&y=2");
    const tags = searchParam.array("tag");
    tags.value = ["a", "b"];
    await tick();
    expect(search()).toBe("?x=1&tag=a&tag=b&y=2");
    tags.value = [];
    await tick();
    expect(search()).toBe("?x=1&y=2");
  });

  it("parse and serialize convert each value; a value that does not parse is dropped", async () => {
    at("http://localhost/list?id=1&id=zz&id=3");
    const ids = searchParam.array("id", { parse: Number });
    expect(ids.value).toEqual([1, 3]);
    ids.value = [...ids.value, 4];
    await tick();
    expect(search()).toBe("?id=1&id=3&id=4");
  });

  it("a default array reads when absent and is left out of the URL", async () => {
    at("http://localhost/list");
    const cols = searchParam.array("col", { default: ["name", "date"] });
    expect(cols.value).toEqual(["name", "date"]);
    cols.value = ["name"];
    await tick();
    expect(search()).toBe("?col=name");
    cols.value = ["name", "date"];
    await tick();
    expect(search()).toBe("");
  });

  it("[] with a non-empty default writes an empty key and reads back as []", async () => {
    at("http://localhost/list");
    const cols = searchParam.array("col", { default: ["name", "date"] });
    cols.value = [];
    expect(cols.value).toEqual([]);
    await tick();
    expect(search()).toBe("?col=");
    at("http://localhost/list?col=");
    expect(searchParam.array("col", { default: ["name"] }).value).toEqual([]);
  });

  it("[] with an empty default removes the key", async () => {
    at("http://localhost/list?tag=a");
    const tags = searchParam.array("tag");
    tags.value = [];
    await tick();
    expect(search()).toBe("");
  });

  it("NaN items are dropped from a number array", async () => {
    at("http://localhost/list");
    const ids = searchParam.array("id", { parse: Number });
    ids.value = [1, Number.NaN, 2];
    await tick();
    expect(search()).toBe("?id=1&id=2");
  });

  it("gives a reader the same array until the key changes", () => {
    at("http://localhost/list?tag=a");
    const tags = searchParam.array("tag");
    expect(tags.value).toBe(tags.value);
  });
});

describe("searchParam(): history and batching", () => {
  beforeEach(() => {
    _setSSR(false);
    setActivePattern("");
  });
  afterEach(() => _setSSR(true));

  it("history: push adds an entry", async () => {
    at("http://localhost/list");
    const before = window.history.length;
    const page = searchParam("page", { default: 1, history: "push" });
    page.value = 2;
    await tick();
    expect(window.history.length).toBe(before + 1);
    expect(search()).toBe("?page=2");
  });

  it("throttle: 0 writes in one tick make one history update", async () => {
    at("http://localhost/list");
    const replace = spyOn(window.history, "replaceState");
    const q = searchParam("q", { throttle: 0 });
    const sort = searchParam("sort", { default: "date", throttle: 0 });
    q.value = "a";
    q.value = "ab";
    sort.value = "name";
    expect(url.query).toEqual({ q: "ab", sort: "name" });
    await Promise.resolve();
    expect(replace).toHaveBeenCalledTimes(1);
    expect(search()).toBe("?q=ab&sort=name");
    replace.mockRestore();
  });

  it("one push in a tick makes the tick's single update a push", async () => {
    at("http://localhost/list");
    const before = window.history.length;
    const replace = spyOn(window.history, "replaceState");
    searchParam("q").value = "a";
    searchParam("page", { default: 1, history: "push" }).value = 2;
    await tick();
    expect(window.history.length).toBe(before + 1);
    expect(replace).not.toHaveBeenCalled();
    expect(search()).toBe("?q=a&page=2");
    replace.mockRestore();
  });

  it("batch() notifies a reader once for several writes", async () => {
    at("http://localhost/list");
    const q = searchParam("q");
    const sort = searchParam("sort");
    const runs: string[] = [];
    const both = compute(() => `${q.value}/${sort.value}`);
    both.subscribe((v) => runs.push(v));
    batch(() => {
      q.value = "a";
      sort.value = "b";
    });
    expect(runs).toEqual(["a/b"]);
    await tick();
  });
});

// ---------------------------------------------------------------------------
// Task 3: bind:value debounces a searchParam() write
// ---------------------------------------------------------------------------

describe("searchParam(): bind:value", () => {
  beforeEach(() => {
    _setSSR(false);
    setActivePattern("");
  });
  afterEach(() => _setSSR(true));

  function typeInto(el: HTMLInputElement, text: string): void {
    el.value = text;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }

  it("typing updates the value at once and the URL once typing stops, 300 ms by default", async () => {
    at("http://localhost/list?q=hat");
    const q = searchParam("q");
    const el = h("input", { "bind:value": q }) as HTMLInputElement;
    expect(el.value).toBe("hat");
    typeInto(el, "b");
    expect(q.value).toBe("b");
    typeInto(el, "bo");
    expect(url.query.q).toBe("bo");
    await Bun.sleep(150);
    expect(search()).toBe("?q=hat");
    typeInto(el, "boots");
    await Bun.sleep(150);
    expect(search()).toBe("?q=hat");
    await Bun.sleep(250);
    expect(search()).toBe("?q=boots");
    expect(el.value).toBe("boots");
  });

  it("debounce sets the wait, and 0 throttles typing as any other write", async () => {
    at("http://localhost/list");
    const replace = spyOn(window.history, "replaceState");
    const quick = searchParam("q", { debounce: 20 });
    const now = searchParam("n", { debounce: 0, throttle: 0 });
    const a = h("input", { "bind:value": quick }) as HTMLInputElement;
    const b = h("input", { "bind:value": now }) as HTMLInputElement;
    typeInto(b, "y");
    await Promise.resolve();
    expect(replace).toHaveBeenCalledTimes(1);
    expect(search()).toBe("?n=y");
    typeInto(a, "x");
    expect(quick.value).toBe("x");
    await Promise.resolve();
    expect(search()).toBe("?n=y");
    await Bun.sleep(50);
    expect(search()).toBe("?n=y&q=x");
    replace.mockRestore();
  });

  it("a direct write after typing wins, in the value and the URL", async () => {
    at("http://localhost/list");
    const q = searchParam("q", { debounce: 20 });
    const el = h("input", { "bind:value": q }) as HTMLInputElement;
    typeInto(el, "typed");
    q.value = "set";
    expect(q.value).toBe("set");
    await Bun.sleep(80);
    expect(q.value).toBe("set");
    expect(el.value).toBe("set");
    expect(search()).toBe("?q=set");
  });

  it("a waiting history call is dropped by a Back or Forward", async () => {
    at("http://localhost/list");
    const replace = spyOn(window.history, "replaceState");
    const q = searchParam("q", { debounce: 20 });
    const el = h("input", { "bind:value": q }) as HTMLInputElement;
    typeInto(el, "typed");
    window.history.pushState(null, "", "http://localhost/other");
    window.dispatchEvent(new Event("popstate"));
    await Bun.sleep(50);
    expect(replace).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe("/other");
    expect(search()).toBe("");
    expect(q.value).toBe(null);
    replace.mockRestore();
  });

  it("a navigation, even to the same path, first writes the waiting value into the entry it leaves", async () => {
    at("http://localhost/list");
    const before = window.history.length;
    const replace = spyOn(window.history, "replaceState");
    const push = spyOn(window.history, "pushState");
    const q = searchParam("q", { debounce: 20 });
    const el = h("input", { "bind:value": q }) as HTMLInputElement;
    typeInto(el, "typed");
    navigate("http://localhost/list?sort=new");
    expect(replace).toHaveBeenCalledTimes(1);
    expect(String(replace.mock.calls[0]?.[2])).toBe("http://localhost/list?q=typed");
    await Bun.sleep(50);
    expect(push).toHaveBeenCalledTimes(1);
    expect(String(push.mock.calls[0]?.[2])).toBe("http://localhost/list?sort=new");
    expect(replace).toHaveBeenCalledTimes(1);
    expect(window.history.length).toBe(before + 1);
    expect(q.value).toBe(null);
    expect(search()).toBe("?sort=new");
    replace.mockRestore();
    push.mockRestore();
  });

  it("a same-page hash link keeps the typed value: it lands with the new hash URL", async () => {
    at("http://localhost/list?q=old");
    const replace = spyOn(window.history, "replaceState");
    const q = searchParam("q", { debounce: 20 });
    const el = h("input", { "bind:value": q }) as HTMLInputElement;
    typeInto(el, "typed");
    const a = document.createElement("a");
    a.setAttribute("href", "#reviews");
    document.body.appendChild(a);
    initRouter();
    let routerLeftIt = false;
    // After the router's listener: happy-dom's own fragment navigation is replaced by the steps below.
    const takeOver = (event: Event): void => {
      routerLeftIt = !event.defaultPrevented;
      event.preventDefault();
    };
    window.addEventListener("click", takeOver);
    a.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    window.removeEventListener("click", takeOver);
    expect(routerLeftIt).toBe(true);
    // What a browser does for a fragment link: a new entry, popstate, then hashchange.
    window.history.pushState(null, "", "http://localhost/list?q=old#reviews");
    window.dispatchEvent(new PopStateEvent("popstate"));
    window.dispatchEvent(new Event("hashchange"));
    expect(q.value).toBe("typed");
    expect(url.hash).toBe("#reviews");
    expect(el.value).toBe("typed");
    await Bun.sleep(50);
    expect(window.location.href).toBe("http://localhost/list?q=typed#reviews");
    expect(replace).toHaveBeenCalledTimes(1);
    a.remove();
    replace.mockRestore();
  });

  it("a hash link to the current hash leaves no target behind: a later Back still drops the call", async () => {
    at("http://localhost/list#reviews");
    const replace = spyOn(window.history, "replaceState");
    const q = searchParam("q", { debounce: 20 });
    const el = h("input", { "bind:value": q }) as HTMLInputElement;
    typeInto(el, "typed");
    const a = document.createElement("a");
    a.setAttribute("href", "#reviews");
    document.body.appendChild(a);
    initRouter();
    // The browser fires neither popstate nor hashchange for the hash already shown.
    const swallow = (event: Event): void => event.preventDefault();
    window.addEventListener("click", swallow);
    a.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    window.removeEventListener("click", swallow);
    a.remove();
    // A Back that lands on that same URL is a Back, not the hash link.
    window.history.replaceState(null, "", "http://localhost/list#reviews");
    replace.mockClear();
    window.dispatchEvent(new PopStateEvent("popstate"));
    await Bun.sleep(50);
    expect(replace).not.toHaveBeenCalled();
    expect(q.value).toBe(null);
    replace.mockRestore();
  });

  it("a Back to a hash entry still drops the waiting call", async () => {
    at("http://localhost/list#top");
    window.history.pushState(null, "", "http://localhost/list#reviews");
    _reinitUrlStore();
    const replace = spyOn(window.history, "replaceState");
    const q = searchParam("q", { debounce: 20 });
    const el = h("input", { "bind:value": q }) as HTMLInputElement;
    typeInto(el, "typed");
    window.history.replaceState(null, "", "http://localhost/list#top");
    replace.mockClear();
    window.dispatchEvent(new PopStateEvent("popstate"));
    window.dispatchEvent(new Event("hashchange"));
    await Bun.sleep(50);
    expect(replace).not.toHaveBeenCalled();
    expect(q.value).toBe(null);
    expect(window.location.href).toBe("http://localhost/list#top");
    replace.mockRestore();
  });

  it("unmounting the element keeps the typed value, and the URL still follows", async () => {
    at("http://localhost/list");
    const q = searchParam("q", { debounce: 20 });
    const form = h("form", null, h("input", { "bind:value": q })) as HTMLFormElement;
    document.body.appendChild(form);
    typeInto(form.querySelector("input") as HTMLInputElement, "typed");
    fireUnmountLifecycles(form);
    form.remove();
    expect(q.value).toBe("typed");
    await Bun.sleep(50);
    expect(search()).toBe("?q=typed");
  });

  it("an element's own onUnmount still runs beside the binding's", () => {
    at("http://localhost/list");
    const q = searchParam("q", { debounce: 20 });
    let unmounted = false;
    const el = h("input", { "bind:value": q, onUnmount: () => (unmounted = true) }) as Element;
    fireUnmountLifecycles(el);
    expect(unmounted).toBe(true);
  });

  it("blur writes the URL at once", () => {
    at("http://localhost/list");
    const q = searchParam("q");
    const el = h("input", { "bind:value": q }) as HTMLInputElement;
    typeInto(el, "boots");
    expect(search()).toBe("");
    el.dispatchEvent(new Event("blur"));
    expect(search()).toBe("?q=boots");
  });

  it("Enter writes the URL at once; other keys do not", () => {
    at("http://localhost/list");
    const q = searchParam("q");
    const el = h("input", { "bind:value": q }) as HTMLInputElement;
    typeInto(el, "hat");
    expect(q.value).toBe("hat");
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
    expect(search()).toBe("");
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(search()).toBe("?q=hat");
  });

  it("a flushed history call does not run again when the wait ends", async () => {
    at("http://localhost/list");
    const replace = spyOn(window.history, "replaceState");
    const q = searchParam("q", { debounce: 20 });
    const el = h("input", { "bind:value": q }) as HTMLInputElement;
    typeInto(el, "hat");
    el.dispatchEvent(new Event("blur"));
    await Bun.sleep(80);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(search()).toBe("?q=hat");
    replace.mockRestore();
  });

  it("a number param binds a number input", async () => {
    at("http://localhost/list?page=2");
    const page = searchParam("page", { default: 1, debounce: 0 });
    const el = h("input", { type: "number", "bind:value": page }) as HTMLInputElement;
    expect(el.value).toBe("2");
    typeInto(el, "5");
    expect(page.value).toBe(5);
    await tick();
    expect(search()).toBe("?page=5");
  });

  it("an array param binds a multiple select, written at once", () => {
    at("http://localhost/list?tag=a");
    const tags = searchParam.array("tag");
    const el = h(
      "select",
      { multiple: true, "bind:value": tags },
      h("option", { value: "a" }, "a"),
      h("option", { value: "b" }, "b"),
    ) as HTMLSelectElement;
    expect(Array.from(el.options).map((o) => o.selected)).toEqual([true, false]);
    for (const option of Array.from(el.options)) option.selected = true;
    el.dispatchEvent(new Event("change", { bubbles: true }));
    expect(tags.value).toEqual(["a", "b"]);
  });
});

// ---------------------------------------------------------------------------
// PRD-135 Task 2: readers update at once, the history call is throttled
// ---------------------------------------------------------------------------

describe("searchParam(): URL throttle", () => {
  beforeEach(() => {
    _setSSR(false);
    setActivePattern("");
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
    _setSSR(true);
  });

  function typeInto(el: HTMLInputElement, text: string): void {
    el.value = text;
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }

  it("a write updates readers at once; the history call waits 50 ms by default", async () => {
    at("http://localhost/list");
    const replace = spyOn(window.history, "replaceState");
    const q = searchParam("q");
    const seen: (string | null)[] = [];
    q.subscribe((value) => seen.push(value));
    q.value = "a";
    expect(seen).toEqual(["a"]);
    expect(url.query.q).toBe("a");
    await Promise.resolve();
    jest.advanceTimersByTime(49);
    expect(replace).not.toHaveBeenCalled();
    expect(search()).toBe("");
    jest.advanceTimersByTime(1);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(search()).toBe("?q=a");
    replace.mockRestore();
  });

  it("200 writes in one second make at most 21 history calls and end on the last value", () => {
    at("http://localhost/list");
    const replace = spyOn(window.history, "replaceState");
    const volume = searchParam("volume", { default: 0 });
    const seen: number[] = [];
    volume.subscribe((value) => seen.push(value));
    for (let i = 1; i <= 200; i++) {
      volume.value = i;
      jest.advanceTimersByTime(5);
    }
    jest.advanceTimersByTime(100);
    expect(seen).toHaveLength(200);
    expect(replace.mock.calls.length).toBeLessThanOrEqual(21);
    expect(replace.mock.calls.length).toBeGreaterThan(1);
    expect(search()).toBe("?volume=200");
    replace.mockRestore();
  });

  it("throttle sets the wait per param, trailing: later writes in the window join it", () => {
    at("http://localhost/list");
    const replace = spyOn(window.history, "replaceState");
    const slow = searchParam("s", { default: 0, throttle: 200 });
    slow.value = 1;
    jest.advanceTimersByTime(150);
    slow.value = 2;
    jest.advanceTimersByTime(49);
    expect(replace).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(search()).toBe("?s=2");
    replace.mockRestore();
  });

  it("throttle: 0 writes the history once per tick", async () => {
    at("http://localhost/list");
    const replace = spyOn(window.history, "replaceState");
    const q = searchParam("q", { throttle: 0 });
    q.value = "a";
    q.value = "ab";
    await Promise.resolve();
    expect(replace).toHaveBeenCalledTimes(1);
    expect(search()).toBe("?q=ab");
    q.value = "abc";
    await Promise.resolve();
    expect(replace).toHaveBeenCalledTimes(2);
    replace.mockRestore();
  });

  it("several params writing in one window make one history call; a push makes it a push", () => {
    at("http://localhost/list");
    const before = window.history.length;
    const replace = spyOn(window.history, "replaceState");
    const push = spyOn(window.history, "pushState");
    searchParam("q").value = "a";
    jest.advanceTimersByTime(10);
    searchParam("page", { default: 1, history: "push" }).value = 2;
    jest.advanceTimersByTime(10);
    searchParam("sort", { default: "date" }).value = "name";
    jest.advanceTimersByTime(100);
    expect(replace).not.toHaveBeenCalled();
    expect(push).toHaveBeenCalledTimes(1);
    expect(window.history.length).toBe(before + 1);
    expect(search()).toBe("?q=a&page=2&sort=name");
    replace.mockRestore();
    push.mockRestore();
  });

  it("bind: typing updates readers per keystroke; the history call waits for typing to stop", () => {
    at("http://localhost/list");
    const replace = spyOn(window.history, "replaceState");
    const q = searchParam("q", { default: "" });
    const seen: string[] = [];
    q.subscribe((value) => seen.push(value));
    const el = h("input", { "bind:value": q }) as HTMLInputElement;
    for (const text of ["b", "bo", "boo", "boot", "boots"]) {
      typeInto(el, text);
      jest.advanceTimersByTime(100);
    }
    expect(seen).toEqual(["b", "bo", "boo", "boot", "boots"]);
    expect(replace).not.toHaveBeenCalled();
    jest.advanceTimersByTime(199);
    expect(replace).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(search()).toBe("?q=boots");
    replace.mockRestore();
  });

  it("bind: on a range input is not typing: the history call waits only for the throttle", () => {
    at("http://localhost/list");
    const replace = spyOn(window.history, "replaceState");
    const vol = searchParam("vol", { ...searchParam.int, default: 0 });
    const el = h("input", { type: "range", "bind:value": vol }) as HTMLInputElement;
    for (const value of ["10", "20", "30"]) {
      typeInto(el, value);
      jest.advanceTimersByTime(10);
    }
    expect(vol.value).toBe(30);
    jest.advanceTimersByTime(20);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(search()).toBe("?vol=30");
    replace.mockRestore();
  });

  it("bind: on a range input types the value for an int or float param", () => {
    at("http://localhost/list?vol=40&gain=0.5");
    const vol = searchParam("vol", { ...searchParam.int, default: 0 });
    const gain = searchParam("gain", searchParam.float);
    const a = h("input", { type: "range", "bind:value": vol }) as HTMLInputElement;
    const b = h("input", { type: "range", step: "0.1", "bind:value": gain }) as HTMLInputElement;
    expect(a.value).toBe("40");
    expect(b.value).toBe("0.5");
    typeInto(a, "41");
    typeInto(b, "0.7");
    expect(vol.value).toBe(41);
    expect(gain.value).toBe(0.7);
    jest.advanceTimersByTime(50);
    expect(search()).toBe("?vol=41&gain=0.7");
  });

  it("reload: true moves the route key when the history call happens, not per write", () => {
    at("http://localhost/list");
    const q = searchParam("q", { default: "", reload: true });
    const keys: string[] = [];
    const key = compute(() => _routeKey());
    key.subscribe((value) => keys.push(value));
    const el = h("input", { "bind:value": q }) as HTMLInputElement;
    typeInto(el, "h");
    typeInto(el, "ha");
    typeInto(el, "hat");
    expect(url.query.q).toBe("hat");
    expect(_routeKey()).toBe("/list");
    jest.advanceTimersByTime(300);
    expect(_routeKey()).toBe("/list?q=hat");
    expect(keys).toEqual(["/list?q=hat"]);
    expect(window.history.state.__fastRouteKey).toBe("/list?q=hat");
  });

  it("a direct reload: true write moves the route key after its throttle", () => {
    at("http://localhost/list");
    const cat = searchParam("cat", { default: "all", reload: true });
    cat.value = "feet";
    expect(_routeKey()).toBe("/list");
    jest.advanceTimersByTime(50);
    expect(_routeKey()).toBe("/list?cat=feet");
  });

  it("navigate() writes the waiting value into the entry it leaves, never the next one", async () => {
    at("http://localhost/list");
    const replace = spyOn(window.history, "replaceState");
    const q = searchParam("q", { reload: true });
    q.value = "typed";
    expect(url.href).toBe("http://localhost/list?q=typed");
    navigate("http://localhost/next");
    expect(replace).toHaveBeenCalledTimes(1);
    expect(String(replace.mock.calls[0]?.[2])).toBe("http://localhost/list?q=typed");
    for (let i = 0; i < 5; i++) await Promise.resolve();
    jest.advanceTimersByTime(500);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(window.location.href).toBe("http://localhost/next");
    expect(url.href).toBe("http://localhost/next");
    expect(_routeKey()).toBe("/next");
    replace.mockRestore();
  });

  it("navigate() runs no reload for the page it leaves: the entry keeps the rendered route key", () => {
    at("http://localhost/list");
    const replace = spyOn(window.history, "replaceState");
    const q = searchParam("q", { reload: true });
    const keys: string[] = [];
    compute(() => _routeKey()).subscribe((value) => keys.push(value));
    q.value = "typed";
    navigate("http://localhost/next");
    expect(keys).toEqual([]);
    expect(_routeKey()).toBe("/list");
    expect(replace.mock.calls[0]?.[0]).toEqual({ __fastRouteKey: "/list" });
    replace.mockRestore();
  });

  it("navigate() writes a waiting push as its own entry before the navigation's", async () => {
    at("http://localhost/list");
    const before = window.history.length;
    const push = spyOn(window.history, "pushState");
    const page = searchParam("page", { default: 1, history: "push" });
    page.value = 2;
    navigate("http://localhost/next");
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(push.mock.calls.map((call) => String(call[2]))).toEqual([
      "http://localhost/list?page=2",
      "http://localhost/next",
    ]);
    expect(window.history.length).toBe(before + 2);
    push.mockRestore();
  });

  it("a write after navigate() starts lands on the entry being left, never the next page's", async () => {
    at("http://localhost/list");
    const replace = spyOn(window.history, "replaceState");
    const push = spyOn(window.history, "pushState");
    const q = searchParam("q");
    navigate("http://localhost/next");
    q.value = "late";
    for (let i = 0; i < 5; i++) await Promise.resolve();
    jest.advanceTimersByTime(500);
    expect(replace.mock.calls.map((call) => String(call[2]))).toEqual([
      "http://localhost/list?q=late",
    ]);
    expect(replace.mock.invocationCallOrder[0]).toBeLessThan(push.mock.invocationCallOrder[0] ?? 0);
    expect(window.location.href).toBe("http://localhost/next");
    expect(url.href).toBe("http://localhost/next");
    replace.mockRestore();
    push.mockRestore();
  });

  it("a navigation to another path after a write: a route-key reader sees the new pathname", async () => {
    at("http://localhost/list");
    const seen: string[] = [];
    compute(() => `${url.href}\n${_routeKey()}`).subscribe(() => seen.push(url.pathname));
    searchParam("page", { default: 1, history: "push" }).value = 2;
    jest.advanceTimersByTime(50);
    expect(url.pathname).toBe("/list");
    navigate("/next");
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(seen).toEqual(["/list", "/next"]);
  });

  it("Back to another path after a write: a route-key reader sees the new pathname", () => {
    at("http://localhost/next");
    window.history.pushState(null, "", "http://localhost/list");
    _reinitUrlStore();
    const seen: string[] = [];
    compute(() => `${url.href}\n${_routeKey()}`).subscribe(() => seen.push(url.pathname));
    searchParam("page", { default: 1, history: "push" }).value = 2;
    jest.advanceTimersByTime(50);
    expect(url.pathname).toBe("/list");
    window.history.replaceState(null, "", "http://localhost/next");
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(seen).toEqual(["/list", "/next"]);
  });

  it("a waiting call owed to an entry history has since left is never written", () => {
    at("http://localhost/list");
    const replace = spyOn(window.history, "replaceState");
    const q = searchParam("q");
    q.value = "typed";
    // Another script pushes an entry the router never hears about.
    window.history.pushState(null, "", "http://localhost/elsewhere");
    jest.advanceTimersByTime(500);
    expect(replace).not.toHaveBeenCalled();
    expect(window.location.href).toBe("http://localhost/elsewhere");
    replace.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// PRD-135 Task 1: built-in parsers
// ---------------------------------------------------------------------------

type Issue = { message: string };
type Validation<T> = { value: T; issues?: undefined } | { issues: readonly Issue[] };

/** A hand-written Standard Schema v1 validator: `{ n: number }` with n >= 0. */
function countSchema(options: { async?: boolean } = {}): {
  "~standard": {
    version: 1;
    vendor: string;
    validate: (value: unknown) => Validation<{ n: number }> | Promise<Validation<{ n: number }>>;
    types?: { input: unknown; output: { n: number } };
  };
} {
  function validate(value: unknown): Validation<{ n: number }> {
    if (typeof value !== "object" || value === null) return { issues: [{ message: "object" }] };
    const n = Reflect.get(value, "n");
    if (typeof n !== "number" || n < 0) return { issues: [{ message: "n" }] };
    return { value: { n } };
  }
  return {
    "~standard": {
      version: 1,
      vendor: "test",
      validate: (value) =>
        options.async === true ? Promise.resolve(validate(value)) : validate(value),
    },
  };
}

describe("searchParam(): built-in parsers", () => {
  beforeEach(() => {
    _setSSR(false);
    setActivePattern("");
  });
  afterEach(() => _setSSR(true));

  it("int: base-10 integers round trip; 1.5, 1e3 and hex read as the default", async () => {
    at("http://localhost/list?page=12");
    const page = searchParam("page", { ...searchParam.int, default: 1 });
    expect(page.value).toBe(12);
    page.value = -3;
    await tick();
    expect(search()).toBe("?page=-3");
    page.value = 1;
    await tick();
    expect(search()).toBe("");
    for (const bad of ["1.5", "1e3", "0x10", "", " 2", "abc", "99999999999999999999"]) {
      at(`http://localhost/list?page=${encodeURIComponent(bad)}`);
      expect(searchParam("page", { ...searchParam.int, default: 1 }).value).toBe(1);
    }
  });

  it("float: finite numbers round trip; Infinity and text read as the default", async () => {
    at("http://localhost/list?zoom=1.5");
    const zoom = searchParam("zoom", { ...searchParam.float, default: 1 });
    expect(zoom.value).toBe(1.5);
    at("http://localhost/list?zoom=-2e3");
    expect(zoom.value).toBe(-2000);
    zoom.value = 0.25;
    await tick();
    expect(search()).toBe("?zoom=0.25");
    for (const bad of ["Infinity", "NaN", "", "abc", "0x10", "1.2.3"]) {
      at(`http://localhost/list?zoom=${encodeURIComponent(bad)}`);
      expect(searchParam("zoom", { ...searchParam.float, default: 1 }).value).toBe(1);
    }
  });

  it("boolean: true and false only", async () => {
    at("http://localhost/list?open=true");
    const open = searchParam("open", { ...searchParam.boolean, default: false });
    expect(open.value).toBe(true);
    open.value = false;
    await tick();
    expect(search()).toBe("");
    at("http://localhost/list?open=1");
    expect(searchParam("open", searchParam.boolean).value).toBe(null);
  });

  it("date: YYYY-MM-DD reads as a Date at UTC midnight and writes back", async () => {
    at("http://localhost/list?day=2026-02-28");
    const day = searchParam("day", searchParam.date);
    expect(day.value?.toISOString()).toBe("2026-02-28T00:00:00.000Z");
    day.value = new Date("2026-10-20T15:30:00Z");
    await tick();
    expect(search()).toBe("?day=2026-10-20");
    for (const bad of ["2026-02-30", "2026-2-1", "2026-02-28T00:00:00Z", "tomorrow", ""]) {
      at(`http://localhost/list?day=${encodeURIComponent(bad)}`);
      expect(searchParam("day", searchParam.date).value).toBe(null);
    }
  });

  it("date: a default equal by day is left out of the URL; an invalid Date removes the key", async () => {
    at("http://localhost/list?day=2026-01-02");
    const day = searchParam("day", {
      ...searchParam.date,
      default: new Date("2026-01-01T00:00:00Z"),
    });
    day.value = new Date("2026-01-01T09:00:00Z");
    await tick();
    expect(search()).toBe("");
    at("http://localhost/list?day=2026-01-02");
    day.value = new Date("nope");
    await tick();
    expect(search()).toBe("");
  });

  it("oneOf: only the listed values read; others read as the default", async () => {
    at("http://localhost/list?sort=top");
    const sort = searchParam("sort", { ...searchParam.oneOf(["new", "top"]), default: "new" });
    expect(sort.value).toBe("top");
    at("http://localhost/list?sort=old");
    expect(sort.value).toBe("new");
    sort.value = "top";
    await tick();
    expect(search()).toBe("?sort=top");
  });

  it("json: parses, validates with a Standard Schema, and writes JSON", async () => {
    at(`http://localhost/list?f=${encodeURIComponent('{"n":3}')}`);
    const f = searchParam("f", { ...searchParam.json(countSchema()), default: { n: 0 } });
    expect(f.value).toEqual({ n: 3 });
    f.value = { n: 5 };
    await tick();
    expect(new URLSearchParams(search()).get("f")).toBe('{"n":5}');
    f.value = { n: 0 };
    await tick();
    expect(search()).toBe("");
  });

  it("json: invalid JSON or a value the schema rejects reads as the default", () => {
    for (const bad of ["{n:1}", '{"n":-1}', '"text"', "null"]) {
      at(`http://localhost/list?f=${encodeURIComponent(bad)}`);
      expect(searchParam("f", searchParam.json(countSchema())).value).toBe(null);
    }
  });

  it("json: an async validator throws when the param is made, naming it", () => {
    at("http://localhost/list");
    expect(() =>
      searchParam("filter", {
        ...searchParam.json(countSchema({ async: true })),
        default: { n: 0 },
      }),
    ).toThrow(/searchParam\("filter"\).*async|searchParam\("filter"\).*Promise/);
    at(`http://localhost/list?filter=${encodeURIComponent('{"n":1}')}`);
    expect(() => searchParam("filter", searchParam.json(countSchema({ async: true })))).toThrow(
      /searchParam\("filter"\)/,
    );
  });

  it("works in searchParam.array: invalid items are dropped", async () => {
    at("http://localhost/list?id=1&id=x&id=2.5&id=3");
    const ids = searchParam.array("id", searchParam.int);
    expect(ids.value).toEqual([1, 3]);
    ids.value = [4, 5];
    await tick();
    expect(search()).toBe("?id=4&id=5");
    at("http://localhost/list?s=new&s=bad&s=top");
    expect(searchParam.array("s", searchParam.oneOf(["new", "top"])).value).toEqual(["new", "top"]);
    at(
      `http://localhost/list?f=${encodeURIComponent('{"n":1}')}&f=${encodeURIComponent('{"n":-1}')}`,
    );
    expect(searchParam.array("f", searchParam.json(countSchema())).value).toEqual([{ n: 1 }]);
    expect(() => searchParam.array("f", searchParam.json(countSchema({ async: true })))).toThrow(
      /searchParam\.array\("f"\)|searchParam\("f"\)/,
    );
  });

  it("json: an async validator throws when made with no default and no value in the URL", () => {
    at("http://localhost/list");
    expect(() => searchParam("f", searchParam.json(countSchema({ async: true })))).toThrow(
      /searchParam\("f"\)/,
    );
    expect(() => searchParam.array("f", searchParam.json(countSchema({ async: true })))).toThrow(
      /searchParam\.array\("f"\)/,
    );
  });

  it("int: a non-integer write is rounded", async () => {
    at("http://localhost/list");
    const page = searchParam("page", { ...searchParam.int, default: 1 });
    page.value = 1.5;
    await tick();
    expect(search()).toBe("?page=2");
    page.value = 2.4;
    await tick();
    expect(search()).toBe("?page=2");
    const ids = searchParam.array("id", searchParam.int);
    ids.value = [1.5, 2.4];
    await tick();
    expect(search()).toBe("?page=2&id=2&id=2");
  });

  it("int: -0 reads as 0", () => {
    at("http://localhost/list?page=-0");
    expect(Object.is(searchParam("page", searchParam.int).value, 0)).toBe(true);
  });

  it("int: +1 and 01 read as 1 and a write uses the canonical form", async () => {
    at("http://localhost/list?page=%2B1");
    expect(searchParam("page", searchParam.int).value).toBe(1);
    at("http://localhost/list?page=01");
    const page = searchParam("page", searchParam.int);
    expect(page.value).toBe(1);
    page.value = 7;
    await tick();
    expect(search()).toBe("?page=7");
  });

  it("date: a year outside 0000-9999 removes the key on write", async () => {
    at("http://localhost/list?day=2026-01-02");
    const day = searchParam("day", searchParam.date);
    day.value = new Date(Date.UTC(10000, 0, 1));
    await tick();
    expect(search()).toBe("");
    at("http://localhost/list?day=2026-01-02");
    day.value = new Date(Date.UTC(-1, 0, 1));
    await tick();
    expect(search()).toBe("");
  });

  it("int and float: Infinity and -Infinity remove the key on write", async () => {
    for (const parser of [searchParam.int, searchParam.float]) {
      for (const bad of [Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
        at("http://localhost/list?n=3");
        const n = searchParam("n", parser);
        n.value = bad;
        await tick();
        expect(search()).toBe("");
      }
    }
  });

  it("int and float: Infinity and -Infinity items are dropped from an array", async () => {
    for (const parser of [searchParam.int, searchParam.float]) {
      at("http://localhost/list");
      const ids = searchParam.array("id", parser);
      ids.value = [1, Number.POSITIVE_INFINITY, 2, Number.NEGATIVE_INFINITY];
      await tick();
      expect(search()).toBe("?id=1&id=2");
    }
  });

  it("int: an unsafe integer removes the key on write and is dropped from an array", async () => {
    at("http://localhost/list?page=3");
    const page = searchParam("page", searchParam.int);
    page.value = 1e21;
    await tick();
    expect(search()).toBe("");
    const ids = searchParam.array("id", searchParam.int);
    ids.value = [1, 1e21];
    await tick();
    expect(search()).toBe("?id=1");
  });

  it("int: -0.4 writes 0", async () => {
    at("http://localhost/list");
    const page = searchParam("page", { ...searchParam.int, default: 1 });
    page.value = -0.4;
    await tick();
    expect(search()).toBe("?page=0");
  });

  it("date: leap days exist only in leap years", () => {
    at("http://localhost/list?day=2024-02-29");
    expect(searchParam("day", searchParam.date).value?.toISOString()).toBe(
      "2024-02-29T00:00:00.000Z",
    );
    at("http://localhost/list?day=2023-02-29");
    expect(searchParam("day", searchParam.date).value).toBe(null);
  });

  it("float: .5 and 5. parse", () => {
    at("http://localhost/list?zoom=.5");
    expect(searchParam("zoom", searchParam.float).value).toBe(0.5);
    at("http://localhost/list?zoom=5.");
    expect(searchParam("zoom", searchParam.float).value).toBe(5);
  });

  it("oneOf: an Object.prototype key such as constructor is not a listed value", () => {
    at("http://localhost/list?sort=constructor");
    expect(
      searchParam("sort", { ...searchParam.oneOf(["new", "top"]), default: "new" }).value,
    ).toBe("new");
  });

  it("float, boolean and date work in searchParam.array", async () => {
    at("http://localhost/list?z=1.5&z=x&z=-2");
    const zooms = searchParam.array("z", searchParam.float);
    expect(zooms.value).toEqual([1.5, -2]);
    zooms.value = [0.25, 3];
    await tick();
    expect(search()).toBe("?z=0.25&z=3");

    at("http://localhost/list?b=true&b=yes&b=false");
    const flags = searchParam.array("b", searchParam.boolean);
    expect(flags.value).toEqual([true, false]);
    flags.value = [false];
    await tick();
    expect(search()).toBe("?b=false");

    at("http://localhost/list?d=2024-02-29&d=2023-02-29&d=2026-10-20");
    const days = searchParam.array("d", searchParam.date);
    expect(days.value.map((d) => d.toISOString().slice(0, 10))).toEqual([
      "2024-02-29",
      "2026-10-20",
    ]);
    days.value = [
      new Date(Date.UTC(2026, 0, 1)),
      new Date("nope"),
      new Date(Date.UTC(10000, 0, 1)),
    ];
    await tick();
    expect(search()).toBe("?d=2026-01-01");
  });

  it("json: a validator that throws synchronously still makes the param; a bad value reads as the default", () => {
    const throwing = {
      "~standard": {
        version: 1 as const,
        vendor: "test",
        validate: (value: unknown) => {
          if (typeof value !== "object" || value === null) throw new Error("not an object");
          return { value: value as { n: number } };
        },
      },
    };
    at(`http://localhost/list?f=${encodeURIComponent('"text"')}`);
    const f = searchParam("f", { ...searchParam.json(throwing), default: { n: 0 } });
    expect(f.value).toEqual({ n: 0 });
    at("http://localhost/list");
    expect(searchParam.array("f", searchParam.json(throwing)).value).toEqual([]);
  });

  it("a hand-written serialize that throws propagates from a write", () => {
    at("http://localhost/list");
    const n = searchParam("n", {
      default: 0,
      serialize: (value) => {
        if (value === 1) throw new Error("serialize failed");
        return String(value);
      },
    });
    expect(() => (n.value = 1)).toThrow("serialize failed");
  });

  it("SSR mode: a parser reads the request's query", async () => {
    _setSSR(true);
    const day = searchParam("day", searchParam.date);
    const read = await runWithServerUrl(
      new Request("http://localhost/list?day=2026-03-04"),
      "/list",
      async () => day.value?.toISOString(),
    );
    expect(read).toBe("2026-03-04T00:00:00.000Z");
    _setSSR(false);
  });
});

// ---------------------------------------------------------------------------
// PRD-135 Task 3: q.href(value) and searchParam.href(...pairs) build links
// ---------------------------------------------------------------------------

describe("searchParam(): href links", () => {
  beforeEach(() => {
    _setSSR(false);
    setActivePattern("");
  });
  afterEach(() => _setSSR(true));

  it("q.href(value): the current path and query with the key set, hash kept", () => {
    at("http://localhost/list?q=hat&page=2#top");
    const page = searchParam("page", { ...searchParam.int, default: 1 });
    expect(page.href(3)).toBe("/list?q=hat&page=3#top");
  });

  it("q.href(value): a missing key is appended after the others", () => {
    at("http://localhost/list?q=hat");
    const page = searchParam("page", { default: 1 });
    expect(page.href(2)).toBe("/list?q=hat&page=2");
  });

  it("q.href(default): the key is removed, other keys kept", () => {
    at("http://localhost/list?page=2&q=hat");
    const page = searchParam("page", { default: 1 });
    expect(page.href(1)).toBe("/list?q=hat");
    at("http://localhost/list?page=2");
    expect(searchParam("page", { default: 1 }).href(1)).toBe("/list");
  });

  it("q.href(value): the default is compared by serialize", () => {
    at("http://localhost/list?day=2026-03-04");
    const day = searchParam("day", {
      ...searchParam.date,
      default: new Date("2026-01-01T00:00:00Z"),
    });
    expect(day.href(new Date("2026-01-01T00:00:00Z"))).toBe("/list");
  });

  it("q.href(value): unwritable values remove the key, as writes do", () => {
    at("http://localhost/list?n=2&z=1.5&d=2026-03-04&q=x");
    expect(searchParam("n", { default: 1 }).href(Number.NaN)).toBe("/list?z=1.5&d=2026-03-04&q=x");
    expect(searchParam("z", searchParam.float).href(Infinity)).toBe("/list?n=2&d=2026-03-04&q=x");
    expect(searchParam("d", searchParam.date).href(new Date("nope"))).toBe("/list?n=2&z=1.5&q=x");
    expect(searchParam("q").href(null)).toBe("/list?n=2&z=1.5&d=2026-03-04");
  });

  it("q.href(value): encodes the value as a write does", () => {
    at("http://localhost/list");
    const q = searchParam("q", { default: "" });
    const href = q.href("a b&c");
    q.value = "a b&c";
    expect(href).toBe("/list?q=a+b%26c");
    const written = new URL(url.href);
    expect(written.pathname + written.search).toBe(href);
  });

  it("q.href(value) does not write the URL", async () => {
    at("http://localhost/list");
    const page = searchParam("page", { default: 1 });
    page.href(5);
    await tick();
    expect(search()).toBe("");
    expect(page.value).toBe(1);
  });

  it("an array param's href writes repeated keys", () => {
    at("http://localhost/list?tag=a&q=x");
    const tags = searchParam.array("tag");
    expect(tags.href(["a", "b"])).toBe("/list?tag=a&tag=b&q=x");
    expect(tags.href([])).toBe("/list?q=x");
  });

  it("q.href(value) in a compute updates as the URL changes", async () => {
    at("http://localhost/list");
    const q = searchParam("q", { default: "" });
    const page = searchParam("page", { default: 1 });
    const next = compute(() => page.href(page.value + 1));
    const seen: string[] = [];
    const stop = next.subscribe((href) => seen.push(href));
    expect(next.value).toBe("/list?page=2");
    page.value = 2;
    expect(next.value).toBe("/list?page=3");
    q.value = "hat";
    expect(next.value).toBe("/list?page=3&q=hat");
    expect(seen.at(-1)).toBe("/list?page=3&q=hat");
    stop();
    await tick();
  });

  it("searchParam.href(...pairs): one URL with every key applied in order", () => {
    at("http://localhost/list?page=4&sort=top#r");
    const q = searchParam("q", { default: "" });
    const page = searchParam("page", { default: 1 });
    const sort = searchParam("sort", { ...searchParam.oneOf(["new", "top"]), default: "new" });
    expect(searchParam.href([q, "shoes"], [page, 1])).toBe("/list?sort=top&q=shoes#r");
    expect(searchParam.href([sort, "new"], [page, 2], [q, "x"])).toBe("/list?page=2&q=x#r");
    expect(searchParam.href()).toBe("/list?page=4&sort=top#r");
  });

  it("searchParam.href(...pairs) is reactive", () => {
    at("http://localhost/list");
    const q = searchParam("q", { default: "" });
    const page = searchParam("page", { default: 1 });
    const first = compute(() => searchParam.href([page, 1]));
    expect(first.value).toBe("/list");
    q.value = "hat";
    expect(first.value).toBe("/list?q=hat");
  });

  it("searchParam.href rejects something that is not a searchParam()", () => {
    at("http://localhost/list");
    // oxlint-disable-next-line typescript/no-explicit-any -- a JavaScript caller
    expect(() => searchParam.href([{ value: 1 } as any, 2])).toThrow(/searchParam\.href/);
  });
});

describe("searchParam(): href on the server", () => {
  it("SSR mode: q.href reads the request URL", async () => {
    _setSSR(true);
    const page = searchParam("page", { default: 1 });
    const q = searchParam("q", { default: "" });
    const read = await runWithServerUrl(
      new Request("http://localhost/list?q=hat&page=2"),
      "/list",
      async () => [page.href(3), page.href(1), searchParam.href([q, ""], [page, 5])],
    );
    expect(read).toEqual(["/list?q=hat&page=3", "/list?q=hat", "/list?page=5"]);
  });

  it("SSR mode: two requests each read their own URL", async () => {
    _setSSR(true);
    const page = searchParam("page", { default: 1 });
    const [a, b] = await Promise.all([
      runWithServerUrl(new Request("http://localhost/a?x=1"), "/a", async () => page.href(2)),
      runWithServerUrl(new Request("http://localhost/b"), "/b", async () => page.href(2)),
    ]);
    expect([a, b]).toEqual(["/a?x=1&page=2", "/b?page=2"]);
  });
});

// ---------------------------------------------------------------------------
// PRD-135 Task 3: the docs' Connect to a store recipe
// ---------------------------------------------------------------------------

describe("searchParam(): connected to a store", () => {
  beforeEach(() => {
    _setSSR(false);
    setActivePattern("");
  });
  afterEach(() => _setSSR(true));

  // The recipe as the docs show it: a component whose root element ends both subscriptions.
  function connect(): {
    sort: SearchParam<"new" | "top">;
    filters: { sort: "new" | "top" };
    view: Element;
  } {
    const sort = searchParam("sort", { ...searchParam.oneOf(["new", "top"]), default: "new" });
    const filters = store({ sort: sort.peek() });
    const stopUrl = sort.subscribe((v) => {
      filters.sort = v;
    });
    const stopStore = compute(() => filters.sort).subscribe((v) => {
      sort.value = v;
    });
    const view = h("section", {
      onUnmount: () => {
        stopUrl();
        stopStore();
      },
    }) as Element;
    return { sort, filters, view };
  }

  it("the URL wins on first load", () => {
    at("http://localhost/list?sort=top");
    expect(connect().filters.sort).toBe("top");
  });

  it("a store write reaches the URL and a URL write reaches the store, without a loop", async () => {
    at("http://localhost/list");
    const replace = spyOn(window.history, "replaceState");
    const { sort, filters } = connect();
    expect(filters.sort).toBe("new");

    filters.sort = "top";
    expect(sort.value).toBe("top");
    await tick();
    expect(search()).toBe("?sort=top");

    sort.value = "new";
    // Read back as the union: tsc narrowed it on the write above.
    expect(filters.sort as string).toBe("new");
    await tick();
    expect(search()).toBe("");
    // One history call per change: the echo back is a no-op.
    expect(replace.mock.calls.length).toBe(2);
    replace.mockRestore();
  });

  it("unmounting ends both subscriptions: neither side writes the other after", async () => {
    at("http://localhost/list");
    const replace = spyOn(window.history, "replaceState");
    const { sort, filters, view } = connect();
    fireUnmountLifecycles(view);

    filters.sort = "top";
    expect(sort.value).toBe("new");
    await tick();
    expect(replace).not.toHaveBeenCalled();

    sort.value = "top";
    filters.sort = "new";
    sort.value = "new";
    expect(filters.sort).toBe("new");
    sort.value = "top";
    expect(filters.sort).toBe("new");
    replace.mockRestore();
  });

  it("Back to an entry moves the store too", async () => {
    at("http://localhost/list");
    const { filters } = connect();
    window.history.pushState(null, "", "/list?sort=top");
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(filters.sort).toBe("top");
  });

  it("SSR mode: the store renders from the request query", async () => {
    _setSSR(true);
    const html = await runWithServerUrl(
      new Request("http://localhost/list?sort=top"),
      "/list",
      async () =>
        renderToString(() => {
          const { filters } = connect();
          return h(
            "p",
            null,
            compute(() => `sort=${filters.sort}`),
          );
        }),
    );
    expect(html).toContain("sort=top");
  });
});

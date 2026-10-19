import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";

import {
  _reinitUrlStore,
  batch,
  compute,
  navigate,
  searchParam,
  setActivePattern,
  url,
} from "@fast/core";

import { fireUnmountLifecycles } from "../../src/dom/events";
import { h } from "../../src/dom/h";
import { _setSSR } from "../../src/reactivity/env";
import {
  _resetServerWriteWarnings,
  _setServerWriteWarning,
} from "../../src/reactivity/server-writes";
import { runWithServerUrl } from "../../src/ssr/server-url";

function at(href: string): void {
  if (window.location.origin !== "http://localhost") window.location.href = "http://localhost/";
  window.history.replaceState(null, "", href);
  _reinitUrlStore();
}

/** Lets the coalesced history update run. */
async function tick(): Promise<void> {
  await Promise.resolve();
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

  it("writes in one tick make one history update", async () => {
    at("http://localhost/list");
    const replace = spyOn(window.history, "replaceState");
    const q = searchParam("q");
    const sort = searchParam("sort", { default: "date" });
    q.value = "a";
    q.value = "ab";
    sort.value = "name";
    expect(url.query).toEqual({ q: "ab", sort: "name" });
    await tick();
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

  it("shows the param in the input and writes typing once it stops, 300 ms by default", async () => {
    at("http://localhost/list?q=hat");
    const q = searchParam("q");
    const el = h("input", { "bind:value": q }) as HTMLInputElement;
    expect(el.value).toBe("hat");
    typeInto(el, "b");
    typeInto(el, "bo");
    await Bun.sleep(150);
    expect(q.value).toBe("hat");
    typeInto(el, "boots");
    await Bun.sleep(150);
    expect(q.value).toBe("hat");
    await Bun.sleep(250);
    expect(q.value).toBe("boots");
    expect(el.value).toBe("boots");
    await tick();
    expect(search()).toBe("?q=boots");
  });

  it("debounce sets the wait, and 0 writes on every input", async () => {
    at("http://localhost/list");
    const quick = searchParam("q", { debounce: 20 });
    const now = searchParam("n", { debounce: 0 });
    const a = h("input", { "bind:value": quick }) as HTMLInputElement;
    const b = h("input", { "bind:value": now }) as HTMLInputElement;
    typeInto(a, "x");
    typeInto(b, "y");
    expect(now.value).toBe("y");
    expect(quick.value).toBe(null);
    await Bun.sleep(50);
    expect(quick.value).toBe("x");
  });

  it("a direct write is immediate and cancels a pending bind: write", async () => {
    at("http://localhost/list");
    const q = searchParam("q", { debounce: 20 });
    const el = h("input", { "bind:value": q }) as HTMLInputElement;
    typeInto(el, "typed");
    q.value = "set";
    expect(q.value).toBe("set");
    await Bun.sleep(50);
    expect(q.value).toBe("set");
    expect(el.value).toBe("set");
  });

  it("a pending bind: write is dropped by a Back or Forward", async () => {
    at("http://localhost/list");
    const q = searchParam("q", { debounce: 20 });
    const el = h("input", { "bind:value": q }) as HTMLInputElement;
    typeInto(el, "typed");
    window.history.pushState(null, "", "http://localhost/other");
    window.dispatchEvent(new Event("popstate"));
    await Bun.sleep(50);
    expect(search()).toBe("");
    expect(q.value).toBe(null);
  });

  it("a pending bind: write is dropped by a navigation, even to the same path", async () => {
    at("http://localhost/list");
    const q = searchParam("q", { debounce: 20 });
    const el = h("input", { "bind:value": q }) as HTMLInputElement;
    typeInto(el, "typed");
    navigate("http://localhost/list?sort=new");
    await Bun.sleep(50);
    expect(q.value).toBe(null);
    expect(search()).toBe("?sort=new");
  });

  it("a pending bind: write is cancelled when its element unmounts", async () => {
    at("http://localhost/list");
    const q = searchParam("q", { debounce: 20 });
    const form = h("form", null, h("input", { "bind:value": q })) as HTMLFormElement;
    document.body.appendChild(form);
    typeInto(form.querySelector("input") as HTMLInputElement, "typed");
    fireUnmountLifecycles(form);
    form.remove();
    await Bun.sleep(50);
    expect(q.value).toBe(null);
  });

  it("an element's own onUnmount still runs beside the binding's", () => {
    at("http://localhost/list");
    const q = searchParam("q", { debounce: 20 });
    let unmounted = false;
    const el = h("input", { "bind:value": q, onUnmount: () => (unmounted = true) }) as Element;
    fireUnmountLifecycles(el);
    expect(unmounted).toBe(true);
  });

  it("blur writes the pending text at once", async () => {
    at("http://localhost/list");
    const q = searchParam("q");
    const el = h("input", { "bind:value": q }) as HTMLInputElement;
    typeInto(el, "boots");
    el.dispatchEvent(new Event("blur"));
    expect(q.value).toBe("boots");
    await tick();
    expect(search()).toBe("?q=boots");
  });

  it("Enter writes the pending text at once", () => {
    at("http://localhost/list");
    const q = searchParam("q");
    const el = h("input", { "bind:value": q }) as HTMLInputElement;
    typeInto(el, "hat");
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
    expect(q.value).toBe(null);
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(q.value).toBe("hat");
  });

  it("a flushed write does not run again when the wait ends", async () => {
    at("http://localhost/list");
    const q = searchParam("q", { debounce: 20 });
    const el = h("input", { "bind:value": q }) as HTMLInputElement;
    typeInto(el, "hat");
    el.dispatchEvent(new Event("blur"));
    q.value = "other";
    await Bun.sleep(50);
    expect(q.value).toBe("other");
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

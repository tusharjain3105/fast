import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _resetBootState } from "../../src/reactivity/env";
import {
  _resetBootLoaderData,
  LOADER_STATE_KEY,
  normalizeLoaderHref,
  pageProps,
  takeBootLoaderData,
  toWireData,
} from "../../src/router/loader";

// Review Focus 3: the page sees on the server exactly what it will see in the browser.
describe("toWireData() - loader values cross as JSON", () => {
  it("turns a Date into its ISO string", () => {
    expect(toWireData({ when: new Date(Date.UTC(2026, 0, 2)) }, "/x")).toEqual({
      when: "2026-01-02T00:00:00.000Z",
    });
  });

  it("turns undefined into null and drops undefined fields", () => {
    expect(toWireData(undefined, "/x")).toBeNull();
    expect(toWireData({ a: undefined, b: 1 }, "/x")).toEqual({ b: 1 });
  });

  it("fails naming the route for a BigInt", () => {
    expect(() => toWireData({ id: 1n }, "/items/:id")).toThrow(/\/items\/:id/);
  });
});

describe("pageProps() - what a page receives", () => {
  it("spreads params and adds params and data", () => {
    expect(pageProps({ id: "1" }, { n: 1 })).toEqual({
      id: "1",
      params: { id: "1" },
      data: { n: 1 },
    });
  });
});

describe("takeBootLoaderData() - the server's data, once", () => {
  beforeEach(() => {
    const script = document.createElement("script");
    script.id = "fast-state";
    script.type = "application/json";
    script.textContent = JSON.stringify({
      [LOADER_STATE_KEY]: { href: "/items/1", data: { n: 1 } },
    });
    document.body.appendChild(script);
    _resetBootState();
    _resetBootLoaderData();
  });

  afterEach(() => {
    document.getElementById("fast-state")?.remove();
    _resetBootState();
    _resetBootLoaderData();
  });

  it("returns the data for the matching href, then nothing", () => {
    expect(takeBootLoaderData("/items/1")).toEqual({ found: true, data: { n: 1 } });
    expect(takeBootLoaderData("/items/1")).toEqual({ found: false });
  });

  it("ignores data rendered for another href", () => {
    expect(takeBootLoaderData("/items/2")).toEqual({ found: false });
  });
});

// PRD-105: a cached page's data was rendered for the cache key's form of the URL.
describe("takeBootLoaderData() - normalized hrefs", () => {
  function bootWith(href: string): void {
    const script = document.createElement("script");
    script.id = "fast-state";
    script.type = "application/json";
    script.textContent = JSON.stringify({ [LOADER_STATE_KEY]: { href, data: { n: 1 } } });
    document.body.appendChild(script);
    _resetBootState();
    _resetBootLoaderData();
  }

  afterEach(() => {
    document.getElementById("fast-state")?.remove();
    _resetBootState();
    _resetBootLoaderData();
  });

  it("adopts the data when the browser's query is in another order", () => {
    bootWith("/search?a=1&b=2");
    expect(takeBootLoaderData("/search?b=2&a=1")).toEqual({ found: true, data: { n: 1 } });
  });

  it("adopts the data for an empty query or a hash", () => {
    bootWith("/search");
    expect(takeBootLoaderData("/search?#top")).toEqual({ found: true, data: { n: 1 } });
  });

  it("a static page's data, recorded for the path alone, is adopted whatever the query", () => {
    const script = document.createElement("script");
    script.id = "fast-state";
    script.type = "application/json";
    script.textContent = JSON.stringify({
      [LOADER_STATE_KEY]: { href: "/plain", data: { n: 1 }, pathOnly: true },
    });
    document.body.appendChild(script);
    _resetBootState();
    _resetBootLoaderData();
    expect(takeBootLoaderData("/plain?ref=x")).toEqual({ found: true, data: { n: 1 } });
  });

  it("does not adopt data rendered for a different query", () => {
    bootWith("/search?a=1");
    expect(takeBootLoaderData("/search?a=2")).toEqual({ found: false });
  });
});

describe("normalizeLoaderHref() - the cache key's form of a URL", () => {
  it("sorts parameters by name and drops an empty query and the hash", () => {
    expect(normalizeLoaderHref("/s?b=2&a=1")).toBe("/s?a=1&b=2");
    expect(normalizeLoaderHref("/s?")).toBe("/s");
    expect(normalizeLoaderHref("/s?a=1#x")).toBe("/s?a=1");
  });

  it("keeps the order of a repeated key's values, which can carry meaning", () => {
    expect(normalizeLoaderHref("/s?t=x&b=1&t=y")).toBe("/s?b=1&t=x&t=y");
    expect(normalizeLoaderHref("/s?t=y&t=x")).not.toBe(normalizeLoaderHref("/s?t=x&t=y"));
  });
});

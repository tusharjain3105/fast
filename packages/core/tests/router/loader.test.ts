import { GlobalRegistrator } from "@happy-dom/global-registrator";

if (typeof document === "undefined") GlobalRegistrator.register();

import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _resetBootState } from "../../src/reactivity/env";
import {
  _resetBootLoaderData,
  LOADER_STATE_KEY,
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

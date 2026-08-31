import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { _resolveChannelUrl, channel } from "../../src/reactivity/channel";
import { _setSSR } from "../../src/reactivity/env";
import { live } from "../../src/reactivity/live";

// Found by crawling the website: /ws returns HTTP 500 with
// "ReferenceError: location is not defined", thrown from the page body at
//   channel(`ws://${location.host}/ws/ws`)
//
// Two separate problems behind that one crash:
//   1. channel() and live() open their connection eagerly with no isSSR guard,
//      so the server tries to dial out during renderToString().
//   2. channel() only accepts an absolute ws:// URL, which forces every caller
//      to read `location` in the component body. Components run during SSR,
//      where there is no location. Its sibling live() takes a relative path
//      ("/api/events") and so never puts the author in that position.
describe("real-time primitives during SSR", () => {
  const originalWS = (globalThis as Record<string, unknown>).WebSocket;
  const originalES = (globalThis as Record<string, unknown>).EventSource;
  let wsUrls: string[] = [];
  let esUrls: string[] = [];

  beforeEach(() => {
    wsUrls = [];
    esUrls = [];
    class SpyWS {
      constructor(url: string) {
        wsUrls.push(url);
      }
      close(): void {}
    }
    class SpyES {
      constructor(url: string) {
        esUrls.push(url);
      }
      addEventListener(): void {}
      close(): void {}
    }
    (globalThis as Record<string, unknown>).WebSocket = SpyWS;
    (globalThis as Record<string, unknown>).EventSource = SpyES;
  });

  afterEach(() => {
    _setSSR(false);
    (globalThis as Record<string, unknown>).WebSocket = originalWS;
    (globalThis as Record<string, unknown>).EventSource = originalES;
  });

  it("channel() does not open a socket during SSR", () => {
    _setSSR(true);
    channel("/ws");
    expect(wsUrls).toEqual([]);
  });

  it("live() does not open a stream during SSR", () => {
    _setSSR(true);
    live("/api/events");
    expect(esUrls).toEqual([]);
  });

  // Pure: no globalThis.location mutation. Overriding the global collided with
  // happy-dom once another test file had registered it, so these passed under
  // --parallel and failed in a serial run.
  it("resolves a relative path against the origin", () => {
    expect(_resolveChannelUrl("/ws", { protocol: "http:", host: "example.test:3000" })).toBe(
      "ws://example.test:3000/ws",
    );
  });

  it("upgrades to wss:// on an https origin", () => {
    expect(_resolveChannelUrl("/ws", { protocol: "https:", host: "example.test" })).toBe(
      "wss://example.test/ws",
    );
  });

  it("leaves an absolute URL untouched", () => {
    expect(
      _resolveChannelUrl("ws://other.host:9999/socket", { protocol: "http:", host: "x" }),
    ).toBe("ws://other.host:9999/socket");
  });

  it("leaves a relative path alone when there is no origin (SSR)", () => {
    expect(_resolveChannelUrl("/ws", undefined)).toBe("/ws");
  });
});

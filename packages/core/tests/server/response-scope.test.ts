import { describe, expect, it } from "bun:test";

import {
  _cookiesForRequest,
  _csrfIssued,
  _markCsrfIssued,
  _responseSetCookies,
  _runWithResponseCookies,
  type ResponseCookies,
} from "../../src/server/cookie";
import { _runInResponseScope } from "../../src/server/response-scope";
import {
  _attachInlineSources,
  _collectInlineSources,
  type InlineSources,
} from "../../src/ssr/inline-sources";

// PRD-153: the cookie jar and the inline sources of one response share one scope, and
// opening either one keeps the other, as two separate scopes did.

const SOURCES: InlineSources = { scriptSrc: ["'nonce-a'"], styleSrc: ["'nonce-a'"] };

function box(): ResponseCookies {
  return {
    request: new Request("http://localhost/", { headers: { cookie: "a=1" } }),
    jar: undefined,
  };
}

// ---------------------------------------------------------------------------
// Task 2: one scope for the jar and the sources
// ---------------------------------------------------------------------------

describe("_runInResponseScope(): the jar and the sources of one response", () => {
  it("a write and an attach inside one scope land in its box and list", () => {
    const cookies = box();
    const inline: InlineSources[] = [];
    _runInResponseScope({ cookies, inline }, () => {
      _cookiesForRequest(new Request("http://localhost/")).set("b", "2");
      _markCsrfIssued();
      _attachInlineSources(new Response("x"), SOURCES);
    });
    expect(_responseSetCookies(cookies)[0]).toStartWith("b=2;");
    expect(_csrfIssued(cookies)).toBe(true);
    expect(inline).toEqual([SOURCES]);
  });

  it("opening the jar inside a collection keeps the collection, and the other way round", () => {
    const outerInline: InlineSources[] = [];
    const cookies = box();
    _collectInlineSources(outerInline, () =>
      _runWithResponseCookies(cookies, () => {
        expect(_cookiesForRequest(new Request("http://localhost/")).get("a")).toBe("1");
        _attachInlineSources(new Response("x"), SOURCES);
      }),
    );
    expect(outerInline).toEqual([SOURCES]);

    const outerCookies = box();
    const innerInline: InlineSources[] = [];
    _runWithResponseCookies(outerCookies, () =>
      _collectInlineSources(innerInline, () => {
        _cookiesForRequest(new Request("http://localhost/")).set("c", "3");
        _attachInlineSources(new Response("x"), SOURCES);
      }),
    );
    expect(_responseSetCookies(outerCookies)[0]).toStartWith("c=3;");
    expect(innerInline).toEqual([SOURCES]);
  });

  it("outside any scope: a jar of the request's own, nothing collected", () => {
    const jar = _cookiesForRequest(
      new Request("http://localhost/", { headers: { cookie: "z=9" } }),
    );
    expect(jar.get("z")).toBe("9");
    expect(() => _attachInlineSources(new Response("x"), SOURCES)).not.toThrow();
  });
});

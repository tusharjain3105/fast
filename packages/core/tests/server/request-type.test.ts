import { describe, expect, it } from "bun:test";

import { getRequestType } from "../../src/server/request-type";

function req(headers: Record<string, string>): Request {
  return new Request("http://localhost/users", { headers });
}

// ---------------------------------------------------------------------------
// Task 3: getRequestType() — html | nav | api detection
// ---------------------------------------------------------------------------
describe("getRequestType() — request type detection", () => {
  it("returns 'nav' when X-Fast-Nav is '1'", () => {
    expect(getRequestType(req({ "X-Fast-Nav": "1" }))).toBe("nav");
  });

  it("returns 'api' when Accept contains application/json", () => {
    expect(getRequestType(req({ Accept: "application/json" }))).toBe("api");
  });

  it("returns 'html' by default (browser Accept)", () => {
    expect(getRequestType(req({ Accept: "text/html,application/xhtml+xml" }))).toBe("html");
  });

  it("returns 'html' when no relevant headers are present", () => {
    expect(getRequestType(req({}))).toBe("html");
  });

  it("prioritises X-Fast-Nav over Accept: application/json", () => {
    expect(getRequestType(req({ "X-Fast-Nav": "1", Accept: "application/json" }))).toBe("nav");
  });

  it("detects application/json among multiple Accept values", () => {
    expect(getRequestType(req({ Accept: "text/plain, application/json;q=0.9" }))).toBe("api");
  });

  it("is case-insensitive on header names", () => {
    expect(getRequestType(req({ "x-fast-nav": "1" }))).toBe("nav");
  });

  it("does not treat X-Fast-Nav values other than '1' as nav", () => {
    expect(getRequestType(req({ "X-Fast-Nav": "0", Accept: "text/html" }))).toBe("html");
  });
});

// ---------------------------------------------------------------------------
// PRD-38: Sec-Fetch-Dest discrimination
//
// Accept alone cannot tell a document request from a fetch(). Measured against
// a real browser:
//
//   navigation                 Accept: text/html,...      Sec-Fetch-Dest: document
//   fetch(url)                 Accept: * / *              Sec-Fetch-Dest: empty
//   fetch(url, {Accept: json}) Accept: application/json    Sec-Fetch-Dest: empty
//
// The middle row is the problem: a bare fetch() from the app's own code sends
// `* / *`, which the Accept rule classifies as a document request. That is
// latent while API routes live under /api/* where no page competes for the URL,
// and becomes wrong the moment one file serves both.
//
// Sec-Fetch-Dest is sent automatically by every browser that matters and
// answers exactly the question being asked. Accept stays as the fallback for
// clients that send no Sec-Fetch-* headers at all: curl, server-to-server
// callers, and older browsers.
// ---------------------------------------------------------------------------
describe("getRequestType() - Sec-Fetch-Dest discrimination", () => {
  it("returns 'html' for a document request", () => {
    expect(
      getRequestType(
        req({ "Sec-Fetch-Dest": "document", Accept: "text/html,application/xhtml+xml" }),
      ),
    ).toBe("html");
  });

  it("returns 'api' for a bare fetch(), which Accept alone misreads as html", () => {
    // The case this whole change exists for.
    expect(getRequestType(req({ "Sec-Fetch-Dest": "empty", Accept: "*/*" }))).toBe("api");
  });

  it("returns 'api' for a fetch() that does ask for json", () => {
    expect(getRequestType(req({ "Sec-Fetch-Dest": "empty", Accept: "application/json" }))).toBe(
      "api",
    );
  });

  it("treats any non-document destination as api", () => {
    // iframe, worker, script and the rest are all programmatic consumers as far
    // as this decision goes; only a top-level document wants HTML.
    for (const dest of ["empty", "iframe", "worker", "script", "object", "embed"]) {
      expect(getRequestType(req({ "Sec-Fetch-Dest": dest }))).toBe("api");
    }
  });

  it("prefers Sec-Fetch-Dest over a text/html Accept", () => {
    // A fetch() can carry any Accept the caller likes; the destination is the
    // browser's own account of what the request is for.
    expect(getRequestType(req({ "Sec-Fetch-Dest": "empty", Accept: "text/html" }))).toBe("api");
  });

  it("prefers Sec-Fetch-Dest over an application/json Accept", () => {
    expect(getRequestType(req({ "Sec-Fetch-Dest": "document", Accept: "application/json" }))).toBe(
      "html",
    );
  });

  it("keeps X-Fast-Nav ahead of Sec-Fetch-Dest", () => {
    // A Fast navigation is a fetch() and so carries Sec-Fetch-Dest: empty, but
    // it wants the nav partial rather than the API response.
    expect(getRequestType(req({ "X-Fast-Nav": "1", "Sec-Fetch-Dest": "empty" }))).toBe("nav");
  });

  it("is case-insensitive on the header name", () => {
    expect(getRequestType(req({ "sec-fetch-dest": "document" }))).toBe("html");
  });

  describe("clients that send no Sec-Fetch-* headers", () => {
    it("falls back to Accept for a json request", () => {
      expect(getRequestType(req({ Accept: "application/json" }))).toBe("api");
    });

    it("falls back to html for curl's default Accept", () => {
      expect(getRequestType(req({ Accept: "*/*" }))).toBe("html");
    });

    it("falls back to html when there is no Accept at all", () => {
      expect(getRequestType(req({}))).toBe("html");
    });

    it("ignores an empty Sec-Fetch-Dest rather than treating it as api", () => {
      // A proxy that strips the value but leaves the header must not silently
      // flip every navigation to JSON.
      expect(getRequestType(req({ "Sec-Fetch-Dest": "", Accept: "text/html" }))).toBe("html");
    });
  });
});

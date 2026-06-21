import { describe, expect, it } from "bun:test";

import { getHeader, setHeader } from "../../src/server/headers";

// ---------------------------------------------------------------------------
// Task 2: getHeader — normalised request header access
// ---------------------------------------------------------------------------
describe("getHeader — case-insensitive lookup", () => {
  it("returns the value for an exact-match lowercase key", () => {
    const headers = { "accept-language": "en-US" };
    expect(getHeader(headers, "accept-language")).toBe("en-US");
  });

  it("normalises the name to lowercase before lookup", () => {
    const headers = { "content-type": "application/json" };
    expect(getHeader(headers, "Content-Type")).toBe("application/json");
    expect(getHeader(headers, "CONTENT-TYPE")).toBe("application/json");
  });

  it("returns undefined for a missing header", () => {
    expect(getHeader({}, "x-missing")).toBeUndefined();
  });

  it("returns the value from a mixed-case stored header when queried lowercase", () => {
    // If Elysia normalises incoming headers to lowercase this still works.
    const headers = { "x-custom-header": "fast" };
    expect(getHeader(headers, "X-Custom-Header")).toBe("fast");
  });
});

// ---------------------------------------------------------------------------
// Task 2: setHeader — normalised response header write
// ---------------------------------------------------------------------------
describe("setHeader — write to set.headers", () => {
  it("writes the header with a normalised lowercase name", () => {
    const set = { headers: {} as Record<string, string> };
    setHeader(set, "X-Powered-By", "Fast");
    expect(set.headers["x-powered-by"]).toBe("Fast");
  });

  it("overwrites an existing header", () => {
    const set = { headers: { "content-type": "text/plain" } as Record<string, string> };
    setHeader(set, "Content-Type", "application/json");
    expect(set.headers["content-type"]).toBe("application/json");
  });

  it("does not create keys under non-normalised name", () => {
    const set = { headers: {} as Record<string, string> };
    setHeader(set, "X-Custom", "value");
    expect(set.headers["X-Custom"]).toBeUndefined();
    expect(set.headers["x-custom"]).toBe("value");
  });
});

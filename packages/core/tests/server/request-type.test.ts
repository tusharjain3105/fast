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

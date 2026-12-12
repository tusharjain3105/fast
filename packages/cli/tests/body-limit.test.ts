import { describe, expect, it } from "bun:test";

import { limitBody, passesUnread } from "../src/body-limit";

// PRD-78 FR1's cap as limitBody applies it, pinned for PRD-153's GET and HEAD shortcut:
// a bodyless GET is passed through without its Transfer-Encoding being read, and every
// other case answers as before.

const LIMIT = 10;

function request(method: string, headers: Record<string, string>, body?: BodyInit): Request {
  return new Request("http://localhost/x", { method, headers, body });
}

// ---------------------------------------------------------------------------
// Task 2: limitBody
// ---------------------------------------------------------------------------

describe("limitBody(): the request to answer, or the 413", () => {
  it("GET and HEAD with no Content-Length: the request itself", () => {
    for (const method of ["GET", "HEAD"]) {
      const req = request(method, {});
      expect(limitBody(req, LIMIT)).toBe(req);
      const chunked = request(method, { "transfer-encoding": "chunked" });
      expect(limitBody(chunked, LIMIT)).toBe(chunked);
    }
  });

  it("a declared length over the cap is a 413 on any method, GET included", () => {
    for (const method of ["GET", "HEAD", "POST"]) {
      const answer = limitBody(request(method, { "content-length": "11" }), LIMIT);
      expect(answer).toBeInstanceOf(Response);
      expect((answer as Response).status).toBe(413);
      expect((answer as Response).headers.get("connection")).toBe("close");
    }
    const under = request("GET", { "content-length": "10" });
    expect(limitBody(under, LIMIT)).toBe(under);
  });

  it("a POST with no length and no Transfer-Encoding: the request itself", () => {
    const req = request("POST", {});
    expect(limitBody(req, LIMIT)).toBe(req);
  });

  it("a POST whose length is not a plain number is counted as it arrives", async () => {
    const over = limitBody(request("POST", { "content-length": "1, 1" }, "x".repeat(11)), LIMIT);
    expect(over).toBeInstanceOf(Promise);
    expect(((await over) as Response).status).toBe(413);
    const under = await limitBody(request("POST", { "content-length": "x" }, "short"), LIMIT);
    expect(under).toBeInstanceOf(Request);
    expect(await (under as Request).text()).toBe("short");
    expect((under as Request).headers.get("content-length")).toBe("5");
  });
});

// ---------------------------------------------------------------------------
// PRD-153 round 2: the cap decided without reading, for a request's one closure
// ---------------------------------------------------------------------------

describe("passesUnread(): limitBody hands the request back without reading it", () => {
  const cases: [string, Record<string, string>, string | undefined][] = [
    ["GET", {}, undefined],
    ["GET", { "content-length": "10" }, undefined],
    ["GET", { "content-length": "11" }, undefined],
    ["GET", { "transfer-encoding": "chunked" }, undefined],
    ["POST", {}, undefined],
    ["POST", { "content-length": "5" }, "short"],
    ["POST", { "content-length": "10" }, "x".repeat(10)],
    ["POST", { "content-length": "11" }, "x".repeat(11)],
    ["POST", { "content-length": "1, 1" }, "x"],
    ["POST", { "content-length": " 5" }, "short"],
    ["POST", { "transfer-encoding": "chunked" }, "x"],
    ["DELETE", {}, undefined],
    ["PUT", { "content-length": "2" }, "{}"],
  ];

  it("is true only where limitBody returns the request itself", () => {
    for (const [method, headers, body] of cases) {
      const req = request(method, headers, body);
      if (passesUnread(req, LIMIT)) expect(limitBody(req, LIMIT)).toBe(req);
    }
  });

  it("is true for a declared length within the cap and for no body at all", () => {
    expect(passesUnread(request("POST", { "content-length": "10" }, "x".repeat(10)), LIMIT)).toBe(
      true,
    );
    expect(passesUnread(request("POST", {}), LIMIT)).toBe(true);
    expect(passesUnread(request("GET", {}), LIMIT)).toBe(true);
  });

  it("is false for anything limitBody refuses or has to count", () => {
    expect(passesUnread(request("POST", { "content-length": "11" }, "x".repeat(11)), LIMIT)).toBe(
      false,
    );
    expect(passesUnread(request("POST", { "transfer-encoding": "chunked" }, "x"), LIMIT)).toBe(
      false,
    );
    expect(passesUnread(request("POST", { "content-length": "1, 1" }, "x"), LIMIT)).toBe(false);
  });
});

describe("limitBody(): a Content-Length that arrives with Transfer-Encoding", () => {
  it("is counted as it arrives, so a small declared length cannot hide a larger body", async () => {
    const req = request(
      "POST",
      { "content-length": "3", "transfer-encoding": "chunked" },
      "x".repeat(LIMIT * 2),
    );
    expect(passesUnread(req, LIMIT)).toBe(false);
    const answer = await limitBody(req, LIMIT);
    expect(answer).toBeInstanceOf(Response);
    expect((answer as Response).status).toBe(413);
  });
});

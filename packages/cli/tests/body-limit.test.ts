import { describe, expect, it } from "bun:test";

import { limitBody } from "../src/body-limit";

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

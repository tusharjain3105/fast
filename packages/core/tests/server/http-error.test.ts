import { describe, expect, it } from "bun:test";

import { error, httpErrorJson, httpErrorPage, isHttpError } from "../../src/server/http-error";

describe("error() - throwable HTTP failures", () => {
  it("carries the status and a default message", () => {
    const failure = error(401);
    expect(failure.status).toBe(401);
    expect(failure.message).toBe("Unauthorized");
    expect(failure).toBeInstanceOf(Error);
  });

  it("keeps a given message", () => {
    expect(error(403, "Members only").message).toBe("Members only");
  });

  it("is recognised by isHttpError and a plain Error is not", () => {
    expect(isHttpError(error(404))).toBe(true);
    expect(isHttpError(new Error("x"))).toBe(false);
    expect(isHttpError({ status: 404 })).toBe(false);
  });
});

describe("httpErrorJson() and httpErrorPage() - answering with the status", () => {
  it("answers a fetch with JSON carrying the status", async () => {
    const res = httpErrorJson(error(404, "Gone"));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Gone" });
  });

  it("answers a page load with an escaped HTML page carrying the status", async () => {
    const res = httpErrorPage(error(403, "<b>no</b>"));
    expect(res.status).toBe(403);
    expect(res.headers.get("content-type")).toContain("text/html");
    const html = await res.text();
    expect(html).toContain("403");
    expect(html).not.toContain("<b>no</b>");
  });
});

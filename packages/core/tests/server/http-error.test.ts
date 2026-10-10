import { describe, expect, it } from "bun:test";

import { error, isHttpError } from "../../src/server/http-error";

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

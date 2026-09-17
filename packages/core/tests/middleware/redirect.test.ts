// PRD-48 — a redirect is recognised by shape, never by a marker.
//
// applyServerNav expects { html, head, state } and fetch() follows a 302
// without telling the caller. A middleware redirect answered as an ordinary
// 302 would hand the client the login page's partial, which would be swapped
// into the current outlet while the address bar still showed the protected
// URL. Recognising by shape means Response.redirect() from any source is
// handled, not only the helper this module exports.

import { describe, expect, it } from "bun:test";

import { isRedirectResponse, redirectResponse, toNavRedirect } from "../../src/middleware/redirect";

describe("redirectResponse() — the helper", () => {
  it("defaults to 302 and carries the location", () => {
    const response = redirectResponse("/login");
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("/login");
  });

  it("accepts another redirect status", () => {
    expect(redirectResponse("/login", 303).status).toBe(303);
  });
});

describe("isRedirectResponse() — recognising by shape", () => {
  it("recognises a redirect built without the helper", () => {
    const plain = new Response(null, { status: 302, headers: { location: "/login" } });
    expect(isRedirectResponse(plain)).toBe(true);
  });

  it("recognises every redirect status that carries a location", () => {
    for (const status of [301, 302, 303, 307, 308]) {
      const response = new Response(null, { status, headers: { location: "/x" } });
      expect(isRedirectResponse(response)).toBe(true);
    }
  });

  it("does not treat a redirect status with no location as a redirect", () => {
    expect(isRedirectResponse(new Response(null, { status: 302 }))).toBe(false);
  });

  it("does not treat an ordinary response as a redirect", () => {
    expect(isRedirectResponse(new Response("hello", { status: 200 }))).toBe(false);
  });
});

describe("toNavRedirect() — what a Fast navigation gets instead", () => {
  it("answers 200 with the target in a redirect field", async () => {
    const response = toNavRedirect(redirectResponse("/login?redirect_to=%2Fadmin"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ redirect: "/login?redirect_to=%2Fadmin" });
  });

  it("produces a body the client can parse as a partial response", async () => {
    const response = toNavRedirect(redirectResponse("/login"));
    expect(response.headers.get("content-type")).toContain("application/json");
  });
});

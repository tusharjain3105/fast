import { describe, expect, it } from "bun:test";

import {
  allowedHostnames,
  checkStudioRequest,
  newStudioToken,
  studioCookieName,
} from "../src/studio/guard";

const TOKEN = "t".repeat(43);
const PORT = 4700;
const options = { token: TOKEN, port: PORT, hostnames: allowedHostnames("127.0.0.1") };

function request(path: string, headers: Record<string, string> = {}, method = "GET"): Request {
  return new Request(`http://127.0.0.1:${PORT}${path}`, {
    method,
    headers: { host: `127.0.0.1:${PORT}`, ...headers },
  });
}

// ---------------------------------------------------------------------------
// Token
// ---------------------------------------------------------------------------

describe("checkStudioRequest(): token", () => {
  it("refuses a request without the token: 401", () => {
    const result = checkStudioRequest(request("/api/status"), options);
    expect(result).toMatchObject({ ok: false, status: 401 });
  });

  it("refuses a wrong token in every place it is read", () => {
    const wrong = "x".repeat(43);
    for (const req of [
      request(`/?token=${wrong}`),
      request("/mcp", { authorization: `Bearer ${wrong}` }, "POST"),
      request("/", { cookie: `${studioCookieName(PORT)}=${wrong}` }),
      request("/", { "x-fast-studio-token": wrong }),
    ]) {
      expect(checkStudioRequest(req, options)).toMatchObject({ ok: false, status: 401 });
    }
  });

  it("first tokened visit: redirects to the same path without the token and sets the cookie", () => {
    const result = checkStudioRequest(request(`/somewhere?token=${TOKEN}&x=1`), options);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.redirect).toBe("/somewhere?x=1");
    expect(result.setCookie).toContain(`${studioCookieName(PORT)}=${TOKEN}`);
    expect(result.setCookie).toContain("HttpOnly");
    expect(result.setCookie).toContain("SameSite=Strict");
    expect(result.setCookie).toContain("Path=/");
  });

  it("the redirect never leaves Studio: a path starting // or holding a backslash goes to /", () => {
    for (const path of ["//evil.com", "///evil.com/x", "//evil.com/%2F..", "/\\evil.com"]) {
      const result = checkStudioRequest(request(`${path}?token=${TOKEN}`), options);
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.redirect).toBe("/");
    }
  });

  it("accepts the cookie, a bearer header and the token header without a redirect", () => {
    for (const req of [
      request("/api/status", { cookie: `a=b; ${studioCookieName(PORT)}=${TOKEN}` }),
      request("/mcp", { authorization: `Bearer ${TOKEN}` }, "POST"),
      request("/api/status", { "x-fast-studio-token": TOKEN }),
    ]) {
      const result = checkStudioRequest(req, options);
      expect(result).toMatchObject({ ok: true });
      if (result.ok) expect(result.redirect).toBeUndefined();
    }
  });

  it("a cookie for another port's Studio does not count", () => {
    const req = request("/", { cookie: `${studioCookieName(PORT + 1)}=${TOKEN}` });
    expect(checkStudioRequest(req, options)).toMatchObject({ ok: false, status: 401 });
  });

  it("newStudioToken(): 256 random bits, url-safe, different each run", () => {
    const a = newStudioToken();
    const b = newStudioToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Object.is(a, b)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Host and Origin (DNS rebinding)
// ---------------------------------------------------------------------------

describe("checkStudioRequest(): Host and Origin", () => {
  const authed = { authorization: `Bearer ${TOKEN}` };

  it("accepts 127.0.0.1, localhost and [::1] on Studio's port", () => {
    for (const host of [`127.0.0.1:${PORT}`, `localhost:${PORT}`, `[::1]:${PORT}`]) {
      expect(checkStudioRequest(request("/", { ...authed, host }), options).ok).toBe(true);
    }
  });

  it("refuses a rebound Host even with the token: 403", () => {
    for (const host of [`evil.example:${PORT}`, `127.0.0.1:${PORT + 1}`, "127.0.0.1", ""]) {
      const result = checkStudioRequest(request("/", { ...authed, host }), options);
      expect(result).toMatchObject({ ok: false, status: 403 });
    }
  });

  it("refuses a foreign Origin even with the token: 403", () => {
    for (const origin of [
      "http://evil.example",
      `http://evil.example:${PORT}`,
      `http://127.0.0.1:${PORT + 1}`,
      `https://127.0.0.1:${PORT}`,
      "null",
    ]) {
      const result = checkStudioRequest(request("/", { ...authed, origin }), options);
      expect(result).toMatchObject({ ok: false, status: 403 });
    }
  });

  it("accepts a same-origin Origin and no Origin at all", () => {
    for (const origin of [`http://127.0.0.1:${PORT}`, `http://localhost:${PORT}`]) {
      expect(checkStudioRequest(request("/", { ...authed, origin }), options).ok).toBe(true);
    }
    expect(checkStudioRequest(request("/", authed), options).ok).toBe(true);
  });

  it("checks Host before the token, so a rebinding page learns nothing", () => {
    const req = request("/", { host: `evil.example:${PORT}` });
    expect(checkStudioRequest(req, options)).toMatchObject({ ok: false, status: 403 });
  });

  it("allowedHostnames(): an unsafe bind host is added, never replacing loopback", () => {
    expect(allowedHostnames("127.0.0.1")).toEqual(["127.0.0.1", "localhost", "[::1]"]);
    expect(allowedHostnames("192.168.1.20")).toContain("192.168.1.20");
    expect(allowedHostnames("192.168.1.20")).toContain("localhost");
  });
});

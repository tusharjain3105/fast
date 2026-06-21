import { describe, expect, it } from "bun:test";

import { signJwt, verifyJwt } from "../src/jwt";

// ---------------------------------------------------------------------------
// Task 2: Cookie adapter — JWT sign/verify
// ---------------------------------------------------------------------------

const SECRET = "a".repeat(32);

describe("signJwt() / verifyJwt() — round-trip", () => {
  it("verifies a freshly signed token and returns the payload", async () => {
    const data = { userId: "123", role: "admin" };
    const token = await signJwt(data, SECRET, 3600);
    const result = await verifyJwt(token, SECRET);
    expect(result).not.toBeNull();
    expect(result?.userId).toBe("123");
    expect(result?.role).toBe("admin");
  });

  it("returns null for an expired token", async () => {
    // maxAge = -1 means exp is already in the past
    const token = await signJwt({ userId: "456" }, SECRET, -1);
    const result = await verifyJwt(token, SECRET);
    expect(result).toBeNull();
  });

  it("returns null for a tampered payload", async () => {
    const data = { userId: "789" };
    const token = await signJwt(data, SECRET, 3600);
    // Tamper the payload part (middle segment)
    const [header, , sig] = token.split(".");
    const tamperedPayload = Buffer.from(
      JSON.stringify({ userId: "HACKED", exp: Date.now() / 1000 + 3600 }),
    ).toString("base64url");
    const tampered = `${header}.${tamperedPayload}.${sig}`;
    const result = await verifyJwt(tampered, SECRET);
    expect(result).toBeNull();
  });

  it("returns null for a token signed with a different secret", async () => {
    const token = await signJwt({ userId: "abc" }, SECRET, 3600);
    const result = await verifyJwt(token, "b".repeat(32));
    expect(result).toBeNull();
  });

  it("returns null for a malformed token string", async () => {
    expect(await verifyJwt("not.a.jwt", SECRET)).toBeNull();
    expect(await verifyJwt("", SECRET)).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Task 2: Cookie adapter — get/set/destroy via createSession
// ---------------------------------------------------------------------------

describe("cookie adapter — get/set/destroy", () => {
  it("set() adds a Set-Cookie header with session data", async () => {
    const { createSession } = await import("../src/create-session");
    const session = createSession({ adapter: "cookie", secret: SECRET });
    const response = new Response("ok");
    await session.set(response, { userId: "u1" });
    const cookie = response.headers.get("Set-Cookie");
    expect(cookie).not.toBeNull();
    expect(cookie).toInclude("HttpOnly");
    expect(cookie).toInclude("SameSite=Lax");
    expect(cookie).toInclude("Max-Age=604800");
    expect(cookie).toInclude("fast_session=");
  });

  it("get() retrieves data set by set()", async () => {
    const { createSession } = await import("../src/create-session");
    const session = createSession({ adapter: "cookie", secret: SECRET });

    const response = new Response("ok");
    await session.set(response, { userId: "u2", role: "editor" });
    const cookieHeader = response.headers.get("Set-Cookie") ?? "";
    // Extract just the cookie value part for the request
    const cookieValue = cookieHeader.split(";")[0]; // "fast_session=<token>"

    const request = new Request("http://localhost/", {
      headers: { Cookie: cookieValue },
    });
    const data = await session.get(request);
    expect(data).not.toBeNull();
    expect(data?.userId).toBe("u2");
    expect(data?.role).toBe("editor");
  });

  it("get() returns null when no cookie is present", async () => {
    const { createSession } = await import("../src/create-session");
    const session = createSession({ adapter: "cookie", secret: SECRET });
    const request = new Request("http://localhost/");
    const data = await session.get(request);
    expect(data).toBeNull();
  });

  it("destroy() sets cookie with Max-Age=0 to clear it", async () => {
    const { createSession } = await import("../src/create-session");
    const session = createSession({ adapter: "cookie", secret: SECRET });
    const response = new Response("ok");
    await session.destroy(response);
    const cookie = response.headers.get("Set-Cookie");
    expect(cookie).toInclude("fast_session=");
    expect(cookie).toInclude("Max-Age=0");
  });
});

// ---------------------------------------------------------------------------
// Task 4: Cookie attributes
// ---------------------------------------------------------------------------

describe("cookie adapter — security attributes", () => {
  it("always sets HttpOnly regardless of config", async () => {
    const { createSession } = await import("../src/create-session");
    const session = createSession({ adapter: "cookie", secret: SECRET });
    const response = new Response("ok");
    await session.set(response, {});
    expect(response.headers.get("Set-Cookie")).toInclude("HttpOnly");
  });

  it("sets Secure when configured", async () => {
    const { createSession } = await import("../src/create-session");
    const session = createSession({ adapter: "cookie", secret: SECRET, secure: true });
    const response = new Response("ok");
    await session.set(response, {});
    expect(response.headers.get("Set-Cookie")).toInclude("Secure");
  });

  it("sets sameSite=strict when configured", async () => {
    const { createSession } = await import("../src/create-session");
    const session = createSession({
      adapter: "cookie",
      secret: SECRET,
      sameSite: "strict",
    });
    const response = new Response("ok");
    await session.set(response, {});
    expect(response.headers.get("Set-Cookie")).toInclude("SameSite=Strict");
  });
});

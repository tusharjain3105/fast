import { describe, expect, it } from "bun:test";

import { Elysia } from "elysia";

import { createSession } from "../src/create-session";
import { deriveSession } from "../src/derive-session";

// ---------------------------------------------------------------------------
// Task 5: Elysia deriveSession() integration
// ---------------------------------------------------------------------------

const SECRET = "a".repeat(32);

describe("deriveSession() — Elysia context integration", () => {
  it("attaches session.data to context after set()", async () => {
    const sessionInstance = createSession({ adapter: "cookie", secret: SECRET });

    const app = new Elysia()
      .use(deriveSession(sessionInstance))
      .get("/login", async (ctx) => {
        await ctx.session.set({ userId: "elysia-u1" });
        return "logged in";
      })
      .get("/profile", async (ctx) => {
        return ctx.session.data ?? null;
      });

    // First request: set session
    const loginResponse = await app.handle(new Request("http://localhost/login"));
    expect(loginResponse.status).toBe(200);
    const setCookie = loginResponse.headers.get("Set-Cookie");
    expect(setCookie).not.toBeNull();

    // Second request: read session
    const profileResponse = await app.handle(
      new Request("http://localhost/profile", {
        headers: { Cookie: (setCookie ?? "").split(";")[0] },
      }),
    );
    expect(profileResponse.status).toBe(200);
    const body = await profileResponse.json();
    expect(body.userId).toBe("elysia-u1");
  });

  it("session.data is null when no session cookie is present", async () => {
    const sessionInstance = createSession({ adapter: "cookie", secret: SECRET });

    const app = new Elysia()
      .use(deriveSession(sessionInstance))
      .get("/me", (ctx) => ctx.session.data ?? null);

    const response = await app.handle(new Request("http://localhost/me"));
    const text = await response.text();
    // Elysia returns an empty body or "null" — both mean no session data
    expect(text === "" || text === "null").toBe(true);
  });

  it("session.destroy() clears the cookie", async () => {
    const sessionInstance = createSession({ adapter: "cookie", secret: SECRET });

    const app = new Elysia()
      .use(deriveSession(sessionInstance))
      .get("/set", async (ctx) => {
        await ctx.session.set({ userId: "elysia-u2" });
        return "set";
      })
      .get("/logout", async (ctx) => {
        await ctx.session.destroy();
        return "logged out";
      });

    const setResp = await app.handle(new Request("http://localhost/set"));
    const cookieHeader = (setResp.headers.get("Set-Cookie") ?? "").split(";")[0];

    const logoutResp = await app.handle(
      new Request("http://localhost/logout", {
        headers: { Cookie: cookieHeader },
      }),
    );
    expect(logoutResp.headers.get("Set-Cookie")).toInclude("Max-Age=0");
  });
});

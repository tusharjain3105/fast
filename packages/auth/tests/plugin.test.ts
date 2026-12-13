import { Database } from "bun:sqlite";
import { beforeAll, describe, expect, it } from "bun:test";

import { Elysia } from "elysia";

import { createAuth } from "../src/create-auth";
import { emailPassword } from "../src/providers";

// ---------------------------------------------------------------------------
// Task 5: Auto-registered Elysia route plugin
// ---------------------------------------------------------------------------
//
// Tests verify that mounting auth.plugin registers all auth endpoints and that
// they respond with correct status codes.

const VALID_SECRET = "plugin-test-secret-long-enough-to-pass";
const BASE_URL = "http://localhost:3000";

function makeAppWithAuth(basePath?: string) {
  const db = new Database(":memory:");

  const auth = createAuth({
    basePath,
    providers: [emailPassword({ verification: false })],
    session: { adapter: "cookie", secret: VALID_SECRET },
    db,
  });

  const app = new Elysia({ aot: false }).use(auth.plugin);
  return { app, auth };
}

async function appFetch(
  app: Elysia,
  path: string,
  options: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<{ status: number; body: unknown }> {
  const req = new Request(`${BASE_URL}${path}`, {
    method: options.method ?? "GET",
    headers: { "Content-Type": "application/json", ...options.headers },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const res = await app.handle(req);
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { status: res.status, body };
}

// ---------------------------------------------------------------------------
// Route registration
// ---------------------------------------------------------------------------

describe("auth.plugin: route registration", () => {
  let app: Elysia;

  beforeAll(() => {
    ({ app } = makeAppWithAuth());
  });

  it("POST /auth/sign-up/email is registered (not 404)", async () => {
    const result = await appFetch(app, "/auth/sign-up/email", {
      method: "POST",
      body: { email: "reg@example.com", password: "Password123!", name: "Reg" },
    });
    expect(result.status).not.toBe(404);
  });

  it("POST /auth/sign-in/email is registered (not 404)", async () => {
    const result = await appFetch(app, "/auth/sign-in/email", {
      method: "POST",
      body: { email: "nobody@example.com", password: "Password123!" },
    });
    // 401 (unknown user) means the route is registered; 404 means it is not.
    expect(result.status).not.toBe(404);
  });

  it("POST /auth/sign-out is registered (not 404)", async () => {
    const result = await appFetch(app, "/auth/sign-out", { method: "POST" });
    expect(result.status).not.toBe(404);
  });

  it("GET /auth/get-session is registered (not 404)", async () => {
    const result = await appFetch(app, "/auth/get-session");
    expect(result.status).not.toBe(404);
  });

  it.each([
    ["/", "/get-session"],
    ["/api/auth/", "/api/auth/get-session"],
  ])("mounts the session route with base path %s", async (basePath, path) => {
    const mounted = makeAppWithAuth(basePath);
    const result = await appFetch(mounted.app, path);
    expect(result.status).toBe(200);
    expect(result.body).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// End-to-end flow through Elysia plugin
// ---------------------------------------------------------------------------

describe("auth.plugin: end-to-end sign-up + sign-in", () => {
  let app: Elysia;

  beforeAll(() => {
    ({ app } = makeAppWithAuth());
  });

  it("sign-up creates a user and returns 200", async () => {
    const result = await appFetch(app, "/auth/sign-up/email", {
      method: "POST",
      body: { email: "e2e@example.com", password: "Password123!", name: "E2E" },
    });
    expect(result.status).toBe(200);
  });

  it("sign-in with correct password returns 200 with token", async () => {
    // Ensure the user exists
    await appFetch(app, "/auth/sign-up/email", {
      method: "POST",
      body: { email: "signin@example.com", password: "Password123!", name: "SignIn" },
    });

    const result = await appFetch(app, "/auth/sign-in/email", {
      method: "POST",
      body: { email: "signin@example.com", password: "Password123!" },
    });
    expect(result.status).toBe(200);
    expect(result.body as Record<string, unknown>).toHaveProperty("token");
  });

  it("sign-in with wrong password returns 401", async () => {
    await appFetch(app, "/auth/sign-up/email", {
      method: "POST",
      body: { email: "wrongpw@example.com", password: "Password123!", name: "WrongPw" },
    });

    const result = await appFetch(app, "/auth/sign-in/email", {
      method: "POST",
      body: { email: "wrongpw@example.com", password: "NotTheRightPassword!" },
    });
    expect(result.status).toBe(401);
  });
});

describe("auth on a Fetch server", () => {
  it("shares persisted signup, signin and signout with server-side session reads", async () => {
    const db = new Database(":memory:");
    try {
      const auth = createAuth({
        providers: [emailPassword({ verification: false })],
        session: { adapter: "cookie", secret: VALID_SECRET },
        db,
      });
      const credentials = { email: "starter@example.test", password: crypto.randomUUID() };
      const post = (path: string, body: object, cookie = "") =>
        auth.handler(
          new Request(BASE_URL + "/auth/" + path, {
            method: "POST",
            headers: { "content-type": "application/json", origin: BASE_URL, cookie },
            body: JSON.stringify(body),
          }),
        );
      const signup = await post("sign-up/email", { ...credentials, name: "Starter" });
      expect(signup.status).toBe(200);
      const signin = await post("sign-in/email", credentials);
      expect(signin.status).toBe(200);
      const cookie = signin.headers
        .getSetCookie()
        .map((entry) => entry.split(";")[0])
        .join("; ");
      const request = new Request(BASE_URL + "/admin", { headers: { cookie } });
      expect((await auth.getSession(request))?.user.email).toBe(credentials.email);
      const account = await auth.getSession(request);
      const expiresAt = new Date(Date.now() + 4 * 86400000);
      db.query("UPDATE session SET expiresAt = ? WHERE id = ?").run(
        expiresAt.toISOString(),
        account!.session.id,
      );
      const refreshed = await auth.getSessionWithHeaders(request);
      expect(refreshed.response?.session.expiresAt.getTime()).toBeGreaterThan(expiresAt.getTime());
      expect(refreshed.headers.getSetCookie().length).toBeGreaterThan(0);
      expect((await post("sign-out", {}, cookie)).status).toBe(200);
      expect(await auth.getSession(request)).toBeNull();
    } finally {
      db.close();
    }
  });
});

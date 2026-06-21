import { Database } from "bun:sqlite";
import { beforeAll, describe, expect, it } from "bun:test";

import { drizzle } from "drizzle-orm/bun-sqlite";
import { Elysia } from "elysia";

import { createAuth } from "../src/create-auth";
import { emailPassword } from "../src/providers";
import { authSchema } from "../src/schema";

// ---------------------------------------------------------------------------
// Task 5: Auto-registered Elysia route plugin
// ---------------------------------------------------------------------------
//
// Tests verify that mounting auth.plugin registers all auth endpoints and that
// they respond with correct status codes.

const VALID_SECRET = "plugin-test-secret-long-enough-to-pass";
const BASE_URL = "http://localhost:3000";

function makeAppWithAuth() {
  const client = new Database(":memory:");
  const db = drizzle(client, { schema: authSchema });

  const auth = createAuth({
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

describe("auth.plugin — route registration", () => {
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
});

// ---------------------------------------------------------------------------
// End-to-end flow through Elysia plugin
// ---------------------------------------------------------------------------

describe("auth.plugin — end-to-end sign-up + sign-in", () => {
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

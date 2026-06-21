import { Database } from "bun:sqlite";
import { beforeAll, describe, expect, it } from "bun:test";

import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { drizzle } from "drizzle-orm/bun-sqlite";

import { migrateAuth } from "../src/migrate";
import { authSchema } from "../src/schema";

// ---------------------------------------------------------------------------
// Task 2: Email/password provider — integration tests via Better Auth handler
// ---------------------------------------------------------------------------

const VALID_SECRET = "test-secret-that-is-long-enough-to-pass";
const BASE_URL = "http://localhost:3000";

function makeAuth() {
  const client = new Database(":memory:");
  const db = drizzle(client, { schema: authSchema });
  // Create tables before Better Auth tries to query them.
  migrateAuth(db);
  return betterAuth({
    secret: VALID_SECRET,
    baseURL: BASE_URL,
    basePath: "/auth",
    database: drizzleAdapter(db, { provider: "sqlite", schema: authSchema }),
    emailAndPassword: { enabled: true, requireEmailVerification: false },
  });
}

async function authFetch(
  auth: { handler: (req: Request) => Promise<Response> },
  path: string,
  options: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Promise<{ status: number; body: unknown; headers: Headers }> {
  const req = new Request(`${BASE_URL}${path}`, {
    method: options.method ?? "GET",
    headers: { "Content-Type": "application/json", ...options.headers },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const res = await auth.handler(req);
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { status: res.status, body, headers: res.headers };
}

// ---------------------------------------------------------------------------
// Sign-up
// ---------------------------------------------------------------------------

describe("emailPassword — sign-up", () => {
  let auth: ReturnType<typeof makeAuth>;

  beforeAll(() => {
    auth = makeAuth();
  });

  it("POST /auth/sign-up/email — creates a new user (200)", async () => {
    const result = await authFetch(auth, "/auth/sign-up/email", {
      method: "POST",
      body: { email: "alice@example.com", password: "Password123!", name: "Alice" },
    });
    expect(result.status).toBe(200);
  });

  it("POST /auth/sign-up/email — response includes user object", async () => {
    const result = await authFetch(auth, "/auth/sign-up/email", {
      method: "POST",
      body: { email: "alice2@example.com", password: "Password123!", name: "Alice2" },
    });
    const body = result.body as Record<string, unknown>;
    expect(body).toHaveProperty("user");
  });

  it("POST /auth/sign-up/email — duplicate email returns 4xx", async () => {
    await authFetch(auth, "/auth/sign-up/email", {
      method: "POST",
      body: { email: "dup@example.com", password: "Password123!", name: "Dup" },
    });
    const result = await authFetch(auth, "/auth/sign-up/email", {
      method: "POST",
      body: { email: "dup@example.com", password: "Password123!", name: "Dup2" },
    });
    expect(result.status).toBeGreaterThanOrEqual(400);
  });
});

// ---------------------------------------------------------------------------
// Sign-in
// ---------------------------------------------------------------------------

describe("emailPassword — sign-in", () => {
  let auth: ReturnType<typeof makeAuth>;

  beforeAll(async () => {
    auth = makeAuth();
    await authFetch(auth, "/auth/sign-up/email", {
      method: "POST",
      body: { email: "bob@example.com", password: "Password123!", name: "Bob" },
    });
  });

  it("POST /auth/sign-in/email — valid credentials returns 200", async () => {
    const result = await authFetch(auth, "/auth/sign-in/email", {
      method: "POST",
      body: { email: "bob@example.com", password: "Password123!" },
    });
    expect(result.status).toBe(200);
  });

  it("POST /auth/sign-in/email — wrong password returns 401", async () => {
    const result = await authFetch(auth, "/auth/sign-in/email", {
      method: "POST",
      body: { email: "bob@example.com", password: "WrongPassword!" },
    });
    expect(result.status).toBe(401);
  });

  it("POST /auth/sign-in/email — unknown email returns 401", async () => {
    const result = await authFetch(auth, "/auth/sign-in/email", {
      method: "POST",
      body: { email: "nobody@example.com", password: "Password123!" },
    });
    expect(result.status).toBe(401);
  });

  it("POST /auth/sign-in/email — response includes token on success", async () => {
    const result = await authFetch(auth, "/auth/sign-in/email", {
      method: "POST",
      body: { email: "bob@example.com", password: "Password123!" },
    });
    expect(result.status).toBe(200);
    const body = result.body as Record<string, unknown>;
    expect(body).toHaveProperty("token");
  });
});

// ---------------------------------------------------------------------------
// Session endpoint
// ---------------------------------------------------------------------------

describe("emailPassword — session", () => {
  let auth: ReturnType<typeof makeAuth>;

  beforeAll(() => {
    auth = makeAuth();
  });

  it("GET /auth/get-session — unauthenticated returns 200", async () => {
    const result = await authFetch(auth, "/auth/get-session");
    expect(result.status).toBe(200);
  });
});

// ---------------------------------------------------------------------------
// Sign-out
// ---------------------------------------------------------------------------

describe("emailPassword — sign-out", () => {
  let auth: ReturnType<typeof makeAuth>;
  let sessionToken: string;

  beforeAll(async () => {
    auth = makeAuth();
    await authFetch(auth, "/auth/sign-up/email", {
      method: "POST",
      body: { email: "carol@example.com", password: "Password123!", name: "Carol" },
    });
    const signIn = await authFetch(auth, "/auth/sign-in/email", {
      method: "POST",
      body: { email: "carol@example.com", password: "Password123!" },
    });
    sessionToken = (signIn.body as Record<string, unknown>).token as string;
  });

  it("POST /auth/sign-out — with valid session returns 200", async () => {
    const result = await authFetch(auth, "/auth/sign-out", {
      method: "POST",
      headers: { Authorization: `Bearer ${sessionToken}` },
    });
    expect(result.status).toBe(200);
  });
});

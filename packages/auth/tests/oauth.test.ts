import { Database } from "bun:sqlite";
import { beforeAll, describe, expect, it } from "bun:test";

import { drizzle } from "drizzle-orm/bun-sqlite";
import { Elysia } from "elysia";

import { createAuth } from "../src/create-auth";
import { emailPassword, github, google } from "../src/providers";
import { authSchema } from "../src/schema";

const VALID_SECRET = "oauth-test-secret-long-enough-to-pass";
const BASE_URL = "http://localhost:3000";

function makeApp() {
  const client = new Database(":memory:");
  const db = drizzle(client, { schema: authSchema });
  const auth = createAuth({
    providers: [
      emailPassword(),
      google({ clientId: "g-id", clientSecret: "g-secret" }),
      github({ clientId: "gh-id", clientSecret: "gh-secret" }),
    ],
    session: { adapter: "cookie", secret: VALID_SECRET },
    db,
  });
  const app = new Elysia({ aot: false }).use(auth.plugin);
  return { app, auth };
}

async function status(app: Elysia, path: string, method = "GET", body?: unknown): Promise<number> {
  const req = new Request(`${BASE_URL}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const res = await app.handle(req);
  return res.status;
}

// ---------------------------------------------------------------------------
// Task 1: OAuth / social provider factories
// ---------------------------------------------------------------------------
describe("oauth providers — factory shape", () => {
  it("google() returns a typed oauth provider config", () => {
    const p = google({ clientId: "id", clientSecret: "secret" });
    expect(p).toEqual({
      type: "oauth",
      provider: "google",
      clientId: "id",
      clientSecret: "secret",
      scopes: undefined,
    });
  });

  it("github() carries optional scopes through", () => {
    const p = github({ clientId: "id", clientSecret: "secret", scopes: ["repo"] });
    expect(p.provider).toBe("github");
    expect(p.scopes).toEqual(["repo"]);
  });
});

describe("oauth providers — route registration", () => {
  let app: Elysia;
  beforeAll(() => {
    ({ app } = makeApp());
  });

  it("registers the social sign-in route (not 404)", async () => {
    const s = await status(app, "/auth/sign-in/social", "POST", { provider: "google" });
    expect(s).not.toBe(404);
  });

  it("registers the OAuth callback route (not 404)", async () => {
    const s = await status(app, "/auth/callback/google");
    expect(s).not.toBe(404);
  });

  it("still serves the email/password routes alongside OAuth", async () => {
    const s = await status(app, "/auth/sign-in/email", "POST", {
      email: "nobody@example.com",
      password: "Password123!",
    });
    expect(s).not.toBe(404);
  });
});

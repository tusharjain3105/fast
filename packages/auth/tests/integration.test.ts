import { Database } from "bun:sqlite";
import { beforeAll, describe, expect, it } from "bun:test";

import { column } from "@fast/core/server";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { Elysia } from "elysia";

// Exercise the package's public entry point — confirms exports are wired.
import { createAuth, emailPassword, github, google, magicLink, otp } from "../src/index";
import { authSchema } from "../src/schema";

const SECRET = "integration-test-secret-long-enough";
const BASE_URL = "http://localhost:3000";

function makeApp() {
  const client = new Database(":memory:");
  const db = drizzle(client, { schema: authSchema });
  const auth = createAuth({
    providers: [
      emailPassword(),
      google({ clientId: "g", clientSecret: "gs" }),
      github({ clientId: "h", clientSecret: "hs" }),
      magicLink({ sendMagicLink: async () => {} }),
      otp({ sendOTP: async () => {} }),
    ],
    session: { adapter: "cookie", secret: SECRET },
    user: { fields: { role: column.text(), plan: column.text() } },
    db,
  });
  const app = new Elysia({ aot: false }).use(auth.plugin);
  return { app, auth };
}

async function notFound(app: Elysia, path: string, method = "GET"): Promise<boolean> {
  const req = new Request(`${BASE_URL}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: method === "POST" ? JSON.stringify({}) : undefined,
  });
  return (await app.handle(req)).status === 404;
}

// ---------------------------------------------------------------------------
// Task 5: integration — all features configured together
// ---------------------------------------------------------------------------
describe("auth integration — combined provider config", () => {
  let app: Elysia;
  // oxlint-disable-next-line typescript/no-explicit-any -- auth instance type is broad here
  let auth: any;
  beforeAll(() => {
    ({ app, auth } = makeApp());
  });

  it("exposes guards on the instance", () => {
    expect(typeof auth.required).toBe("function");
    expect(typeof auth.guest).toBe("function");
    expect(typeof auth.role).toBe("function");
    expect(typeof auth.plan).toBe("function");
  });

  it("registers email/password, social, magic-link and OTP routes", async () => {
    expect(await notFound(app, "/auth/sign-in/email", "POST")).toBe(false);
    expect(await notFound(app, "/auth/sign-in/social", "POST")).toBe(false);
    expect(await notFound(app, "/auth/callback/google")).toBe(false);
    expect(await notFound(app, "/auth/sign-in/magic-link", "POST")).toBe(false);
    expect(await notFound(app, "/auth/email-otp/send-verification-otp", "POST")).toBe(false);
  });

  it("still serves the session endpoint", async () => {
    expect(await notFound(app, "/auth/get-session")).toBe(false);
  });
});

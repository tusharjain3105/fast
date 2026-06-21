import { Database } from "bun:sqlite";
import { beforeAll, describe, expect, it } from "bun:test";

import { column } from "@fast/core/server";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { Elysia } from "elysia";

import { createAuth } from "../src/create-auth";
import { emailPassword } from "../src/providers";
import { authSchema } from "../src/schema";

const SECRET = "user-fields-test-secret-long-enough";
const BASE_URL = "http://localhost:3000";

function makeApp() {
  const client = new Database(":memory:");
  const db = drizzle(client, { schema: authSchema });
  const auth = createAuth({
    providers: [emailPassword()],
    session: { adapter: "cookie", secret: SECRET },
    user: {
      fields: {
        role: column.text(),
        plan: column.text(),
        companyId: column.text(),
      },
    },
    db,
  });
  const app = new Elysia({ aot: false }).use(auth.plugin);
  return { app, client };
}

async function appFetch(app: Elysia, path: string, body: unknown) {
  const req = new Request(`${BASE_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const res = await app.handle(req);
  return res.status;
}

// ---------------------------------------------------------------------------
// Task 4: user-model extension (custom fields)
// ---------------------------------------------------------------------------
describe("user.fields — migration", () => {
  let client: Database;
  beforeAll(() => {
    ({ client } = makeApp());
  });

  it("adds the custom columns to the user table", () => {
    const cols = client.query('PRAGMA table_info("user")').all() as Array<{ name: string }>;
    const names = cols.map((c) => c.name);
    expect(names).toContain("role");
    expect(names).toContain("plan");
    expect(names).toContain("companyId");
  });

  it("keeps the base columns intact", () => {
    const cols = client.query('PRAGMA table_info("user")').all() as Array<{ name: string }>;
    const names = cols.map((c) => c.name);
    expect(names).toContain("email");
    expect(names).toContain("email_verified");
  });
});

describe("user.fields — persistence on sign-up", () => {
  it("persists a custom field provided at sign-up", async () => {
    const { app, client } = makeApp();
    const status = await appFetch(app, "/auth/sign-up/email", {
      email: "cf@example.com",
      password: "Password123!",
      name: "Custom Field",
      role: "admin",
    });
    expect(status).toBe(200);

    const row = client.query('SELECT role FROM "user" WHERE email = ?').get("cf@example.com") as {
      role: string;
    } | null;
    expect(row?.role).toBe("admin");
  });
});

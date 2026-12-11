import { Database } from "bun:sqlite";
import { beforeAll, describe, expect, it } from "bun:test";

import { column, type ColumnBuilder } from "@fast/core/server";
import { Elysia } from "elysia";

import { createAuth } from "../src/create-auth";
import { emailPassword } from "../src/providers";

const SECRET = "user-fields-test-secret-long-enough";
const BASE_URL = "http://localhost:3000";

function makeApp(clientWritableFields?: string[], plan: ColumnBuilder = column.text()) {
  const client = new Database(":memory:");
  const auth = createAuth({
    providers: [emailPassword()],
    session: { adapter: "cookie", secret: SECRET },
    user: {
      fields: {
        role: column.text(),
        plan,
        companyId: column.text(),
      },
      ...(clientWritableFields ? { clientWritableFields } : {}),
    },
    db: client,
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
describe("user.fields: migration", () => {
  let client: Database;
  beforeAll(async () => {
    const made = makeApp();
    client = made.client;
    // Auth tables are created on first use, so make one request before reading them.
    await made.app.handle(new Request(`${BASE_URL}/auth/get-session`));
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
    expect(names).toContain("emailVerified");
  });
});

describe("user.fields: persistence on sign-up", () => {
  it("persists the configured default for a required server-owned field", async () => {
    const { app, client } = makeApp(undefined, column.text().notNull().default("standard"));
    const account = { name: "Test User", password: "Password123!" };
    const email = "default@example.com";
    expect(await appFetch(app, "/auth/sign-up/email", { ...account, email })).toBe(200);
    const saved = client.query('SELECT plan FROM "user" WHERE email = ?');
    expect(saved.get(email)).toEqual({ plan: "standard" });

    const second = "second@example.com";
    const status = await appFetch(app, "/auth/sign-up/email", {
      ...account,
      email: second,
      plan: "client-value",
    });
    expect(status).toBe(200);
    expect(saved.get(second)).toEqual({ plan: "standard" });
  });

  it("requires app provisioning when a required server-owned field has no default", async () => {
    const { app, client } = makeApp(undefined, column.text().notNull());
    const email = "unprovisioned@example.com";
    const status = await appFetch(app, "/auth/sign-up/email", {
      email,
      name: "Test User",
      password: "Password123!",
    });
    expect(status).toBe(400);
    expect(client.query('SELECT plan FROM "user" WHERE email = ?').get(email)).toBeNull();
  });

  it("persists a custom field the app lists in clientWritableFields", async () => {
    const { app, client } = makeApp(["role"]);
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

  it("refuses a custom field at sign-up by default: guards trust role and plan", async () => {
    const { app, client } = makeApp();
    const status = await appFetch(app, "/auth/sign-up/email", {
      email: "evil@example.com",
      password: "Password123!",
      name: "Evil",
      role: "admin",
    });
    expect(status).not.toBe(200);
    const row = client.query('SELECT role FROM "user" WHERE email = ?').get("evil@example.com") as {
      role: string | null;
    } | null;
    expect(row?.role ?? null).not.toBe("admin");
  });
});

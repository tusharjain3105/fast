import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";

import { column, createDb } from "@fast/core/server";
import { Elysia } from "elysia";

import { createAuth } from "../src/create-auth";
import { migrateAuth } from "../src/migrate";
import { emailPassword, google, magicLink, otp } from "../src/providers";

// ---------------------------------------------------------------------------
// Task 3: DB schema auto-migration (Better Auth's own schema and migrator)
// ---------------------------------------------------------------------------

function tableNames(db: Database): string[] {
  const rows = db.query("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
    name: string;
  }>;
  return rows.map((row) => row.name);
}

function columnNames(db: Database, table: string): string[] {
  const rows = db.query(`PRAGMA table_info("${table}")`).all() as Array<{ name: string }>;
  return rows.map((row) => row.name);
}

describe("migrateAuth() — table creation", () => {
  it("creates the user, session, account and verification tables", async () => {
    const db = new Database(":memory:");
    await migrateAuth(db);
    expect(tableNames(db)).toEqual(
      expect.arrayContaining(["user", "session", "account", "verification"]),
    );
  });

  it("uses Better Auth's own column names", async () => {
    const db = new Database(":memory:");
    await migrateAuth(db);
    expect(columnNames(db, "user")).toEqual(
      expect.arrayContaining(["id", "name", "email", "emailVerified", "createdAt", "updatedAt"]),
    );
    expect(columnNames(db, "session")).toContain("userId");
  });

  it("accepts the handle from createDb", async () => {
    const handle = createDb({ url: ":memory:" });
    await migrateAuth(handle);
    expect(tableNames(handle._db)).toContain("user");
  });

  it("adds custom user fields as columns", async () => {
    const db = new Database(":memory:");
    await migrateAuth(db, { role: column.text().def });
    expect(columnNames(db, "user")).toContain("role");
  });

  it("rejects a value that is not a bun:sqlite Database or createDb handle", async () => {
    // oxlint-disable-next-line typescript/no-explicit-any -- deliberately wrong handle
    await expect(migrateAuth({ $client: {} } as any)).rejects.toThrow(/bun:sqlite Database/);
  });
});

describe("migrateAuth() — idempotency", () => {
  it("does not throw when called twice on the same database", async () => {
    const db = new Database(":memory:");
    await migrateAuth(db);
    await migrateAuth(db);
    expect(tableNames(db)).toContain("user");
  });

  it("does not drop existing rows when called on a populated database", async () => {
    const db = new Database(":memory:");
    await migrateAuth(db);

    const now = new Date().toISOString();
    db.query(
      `INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt)
       VALUES ('u1', 'Test', 'test@example.com', 0, ?1, ?1)`,
    ).run(now);

    await migrateAuth(db);

    const rows = db.query(`SELECT id FROM "user" WHERE id = 'u1'`).all();
    expect(rows).toHaveLength(1);
  });

  it("adds a newly configured custom field to an existing user table", async () => {
    const db = new Database(":memory:");
    await migrateAuth(db);
    await migrateAuth(db, { plan: column.text().def });
    expect(columnNames(db, "user")).toContain("plan");
  });
});

describe("createAuth(): tables created on first use", () => {
  it("creates the auth tables before the first auth request is answered", async () => {
    const db = new Database(":memory:");
    const auth = createAuth({
      providers: [emailPassword()],
      session: { adapter: "cookie", secret: "migrate-test-secret-long-enough-to-pass" },
      db,
    });
    const app = new Elysia({ aot: false }).use(auth.plugin);

    const res = await app.handle(
      new Request("http://localhost:3000/auth/sign-up/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "m@example.com", password: "Password123!", name: "M" }),
      }),
    );

    expect(res.status).toBe(200);
    expect(tableNames(db)).toEqual(
      expect.arrayContaining(["user", "session", "account", "verification"]),
    );
  });
});

// ---------------------------------------------------------------------------
// Review fixes: one shared migration, loud failures, standalone limits
// ---------------------------------------------------------------------------
const SECRET = "migrate-test-secret-long-enough-to-pass";

function signUp(app: Elysia, email: string): Promise<Response> {
  return app.handle(
    new Request("http://localhost:3000/auth/sign-up/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "Password123!", name: "M" }),
    }),
  );
}

function makeAuth(db: Database): ReturnType<typeof createAuth> {
  return createAuth({
    providers: [emailPassword()],
    session: { adapter: "cookie", secret: SECRET },
    db,
  });
}

describe("createAuth(): one migration per instance", () => {
  it("two mounts on one db share the migration, and requests on both succeed", async () => {
    const db = new Database(":memory:");
    const auth = makeAuth(db);
    const first = new Elysia({ aot: false }).use(auth.plugin);
    const second = new Elysia({ aot: false }).use(auth.plugin);

    const [a, b] = await Promise.all([
      signUp(first, "a@example.com"),
      signUp(second, "b@example.com"),
    ]);

    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
  });

  it("two instances on one db migrate one after the other, not in a race", async () => {
    const db = new Database(":memory:");
    const first = new Elysia({ aot: false }).use(makeAuth(db).plugin);
    const second = new Elysia({ aot: false }).use(makeAuth(db).plugin);

    const [a, b] = await Promise.all([
      signUp(first, "c@example.com"),
      signUp(second, "d@example.com"),
    ]);

    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
  });
});

describe("createAuth(): migration failures are loud", () => {
  it("a notNull custom field on an existing user table logs the failure with its cause", async () => {
    const db = new Database(":memory:");
    await migrateAuth(db);
    db.query(
      `INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt)
       VALUES ('u1', 'Old', 'old@example.com', 0, ?1, ?1)`,
    ).run(new Date().toISOString());

    const logged: unknown[][] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => {
      logged.push(args);
    };
    try {
      const auth = createAuth({
        providers: [emailPassword()],
        session: { adapter: "cookie", secret: SECRET },
        user: { fields: { tenant: column.text().notNull() } },
        db,
      });
      const app = new Elysia({ aot: false }).use(auth.plugin);
      const res = await signUp(app, "new@example.com");
      expect(res.status).toBe(500);
    } finally {
      console.error = original;
    }

    const failure = logged.find((args) => args[0] === "@fast/auth: auth table migration failed");
    expect(failure).toBeDefined();
    expect(String(failure?.[1])).toMatch(/NOT NULL/i);
  });
});

describe("migrateAuth(): standalone covers what Fast's providers need", () => {
  // migrateAuth() knows the base tables and custom fields, not Better Auth
  // plugins. Fast's magic-link and OTP plugins add no tables today, so a
  // standalone run matches a mounted instance. This is the tripwire for a
  // provider plugin that starts adding tables.
  it("creates the same tables and columns as a mounted instance with every provider", async () => {
    const mounted = new Database(":memory:");
    const auth = createAuth({
      providers: [
        emailPassword(),
        google({ clientId: "g", clientSecret: "gs" }),
        magicLink({ sendMagicLink: async () => {} }),
        otp({ sendOTP: async () => {} }),
      ],
      session: { adapter: "cookie", secret: SECRET },
      db: mounted,
    });
    await new Elysia({ aot: false })
      .use(auth.plugin)
      .handle(new Request("http://localhost:3000/auth/get-session"));

    const standalone = new Database(":memory:");
    await migrateAuth(standalone);

    function shape(db: Database): Record<string, string[]> {
      return Object.fromEntries(
        tableNames(db)
          .sort()
          .map((table) => [table, columnNames(db, table).sort()]),
      );
    }
    expect(shape(standalone)).toEqual(shape(mounted));
  });
});

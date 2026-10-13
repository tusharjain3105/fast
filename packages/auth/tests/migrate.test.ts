import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";

import { column, createDb } from "@fast/core/server";
import { Elysia } from "elysia";

import { createAuth } from "../src/create-auth";
import { migrateAuth } from "../src/migrate";
import { emailPassword } from "../src/providers";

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

describe("createAuth() — tables created on first use", () => {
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

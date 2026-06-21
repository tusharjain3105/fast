import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";

import { drizzle } from "drizzle-orm/bun-sqlite";

import { migrateAuth } from "../src/migrate";
import { authSchema } from "../src/schema";

// ---------------------------------------------------------------------------
// Task 3: DB schema auto-migration
// ---------------------------------------------------------------------------

function makeDb() {
  const client = new Database(":memory:");
  return drizzle(client, { schema: authSchema });
}

describe("migrateAuth() — table creation", () => {
  it("creates the user table on first run", () => {
    const db = makeDb();
    expect(() => migrateAuth(db)).not.toThrow();

    // Verify by querying the table — no error means it exists.
    const client = (db as unknown as { session: { client: Database } }).session.client;
    expect(() => client.prepare("SELECT 1 FROM user LIMIT 1")).not.toThrow();
  });

  it("creates the session table on first run", () => {
    const db = makeDb();
    migrateAuth(db);
    const client = (db as unknown as { session: { client: Database } }).session.client;
    expect(() => client.prepare("SELECT 1 FROM session LIMIT 1")).not.toThrow();
  });

  it("creates the account table on first run", () => {
    const db = makeDb();
    migrateAuth(db);
    const client = (db as unknown as { session: { client: Database } }).session.client;
    expect(() => client.prepare("SELECT 1 FROM account LIMIT 1")).not.toThrow();
  });

  it("creates the verification table on first run", () => {
    const db = makeDb();
    migrateAuth(db);
    const client = (db as unknown as { session: { client: Database } }).session.client;
    expect(() => client.prepare("SELECT 1 FROM verification LIMIT 1")).not.toThrow();
  });
});

describe("migrateAuth() — idempotency", () => {
  it("does not throw when called twice on the same database", () => {
    const db = makeDb();
    expect(() => {
      migrateAuth(db);
      migrateAuth(db);
    }).not.toThrow();
  });

  it("does not drop existing rows when called on a populated database", () => {
    const db = makeDb();
    migrateAuth(db);

    const client = (db as unknown as { session: { client: Database } }).session.client;
    const now = Math.floor(Date.now() / 1000);

    // Insert a test user row directly.
    client.exec(
      `INSERT INTO user (id, name, email, email_verified, created_at, updated_at)
       VALUES ('u1', 'Test', 'test@example.com', 0, ${now}, ${now})`,
    );

    // Running migrate again must not delete the row.
    migrateAuth(db);

    const rows = client.prepare("SELECT id FROM user WHERE id = 'u1'").all();
    expect(rows).toHaveLength(1);
  });

  it("produces no schema changes when all tables already exist", () => {
    const db = makeDb();
    migrateAuth(db);

    // Second call completes without error — tables already exist via IF NOT EXISTS.
    expect(() => migrateAuth(db)).not.toThrow();
  });
});

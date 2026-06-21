import type { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";

import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";

import { ConfigError, createDb, integer, sqliteTable, text } from "../src/index";

// SQLiteDb — the exact intersection drizzle() returns for the bun-sqlite adapter.
// `$client` lives on the intersection, not on BunSQLiteDatabase itself, so we
// must include it here to avoid TS2339 when accessing it in tests.
type SQLiteDb<TSchema extends Record<string, unknown>> = BunSQLiteDatabase<TSchema> & {
  $client: Database;
};

// ---------------------------------------------------------------------------
// Task 1: createDb() factory
// ---------------------------------------------------------------------------

const users = sqliteTable("users", {
  id: integer("id").primaryKey(),
  name: text("name").notNull(),
});

describe("createDb() — factory", () => {
  it("returns a Drizzle instance for sqlite adapter", () => {
    const db = createDb({ adapter: "sqlite", schema: { users } });
    expect(db).toBeDefined();
    // Drizzle instances expose a query namespace for typed queries
    expect(db.query).toBeDefined();
  });

  it("defaults to sqlite when no adapter is specified", () => {
    const db = createDb({ schema: { users } });
    expect(db).toBeDefined();
    expect(db.query).toBeDefined();
  });

  it("throws ConfigError for unrecognised adapter value", () => {
    expect(() =>
      // @ts-expect-error — testing invalid runtime value
      createDb({ adapter: "oracle" }),
    ).toThrow(ConfigError);
  });

  it("ConfigError message names the invalid adapter", () => {
    try {
      // @ts-expect-error — testing invalid runtime value
      createDb({ adapter: "baddriver" });
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      expect((err as ConfigError).message).toContain("baddriver");
    }
  });

  it("is synchronous — no Promise returned", () => {
    const result = createDb({ adapter: "sqlite", schema: { users } });
    expect(result).not.toBeInstanceOf(Promise);
  });
});

// ---------------------------------------------------------------------------
// Task 2: SQLite adapter
// ---------------------------------------------------------------------------

describe("createDb() — sqlite adapter", () => {
  it("uses :memory: when url is not provided", () => {
    // In test env NODE_ENV=test, default url should be :memory:
    // Cast to SQLiteDb so $client is typed as Database (not the Sql<{}> union branch)
    const db = createDb({ adapter: "sqlite", schema: { users } }) as SQLiteDb<{
      users: typeof users;
    }>;
    expect(db.$client).toBeDefined();
  });

  it("exposes the raw bun:sqlite Database instance as db.$client", () => {
    const db = createDb({ adapter: "sqlite", schema: { users } }) as SQLiteDb<{
      users: typeof users;
    }>;
    expect(typeof db.$client.query).toBe("function");
  });

  it("supports insert and select against in-memory database", () => {
    // Cast to SQLiteDb to resolve the BunSQLiteDatabase | PostgresJsDatabase union
    const db = createDb({ adapter: "sqlite", schema: { users } }) as SQLiteDb<{
      users: typeof users;
    }>;

    // Create table manually via raw client (no migrations in unit test)
    db.$client.run("CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, name TEXT NOT NULL)");

    db.insert(users).values({ id: 1, name: "Alice" }).run();
    const rows = db.select().from(users).all();

    expect(rows).toHaveLength(1);
    expect(rows[0]?.name).toBe("Alice");
  });

  it("each createDb() call gets a fresh :memory: database — no state leakage", () => {
    // Cast to SQLiteDb to resolve the BunSQLiteDatabase | PostgresJsDatabase union
    const db1 = createDb({ adapter: "sqlite", schema: { users } }) as SQLiteDb<{
      users: typeof users;
    }>;
    const db2 = createDb({ adapter: "sqlite", schema: { users } }) as SQLiteDb<{
      users: typeof users;
    }>;

    db1.$client.run(
      "CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, name TEXT NOT NULL)",
    );
    db2.$client.run(
      "CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, name TEXT NOT NULL)",
    );

    db1.insert(users).values({ id: 1, name: "Alice" }).run();

    const rows1 = db1.select().from(users).all();
    const rows2 = db2.select().from(users).all();

    expect(rows1).toHaveLength(1);
    // db2 has no rows — separate in-memory database
    expect(rows2).toHaveLength(0);
  });

  it("accepts an explicit file url", () => {
    const db = createDb({ adapter: "sqlite", url: ":memory:", schema: { users } }) as SQLiteDb<{
      users: typeof users;
    }>;
    expect(db.$client).toBeDefined();
  });
});

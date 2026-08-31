import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { DbInstance } from "@fast/core/server";

import { collectSchema, listMigrations, runQuery } from "../src/studio/db";

// Build a real in-memory DbInstance with a tiny schema for introspection tests.
function makeDb(): DbInstance {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE);
    CREATE TABLE posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      author_id INTEGER,
      FOREIGN KEY (author_id) REFERENCES users(id)
    );
  `);
  db.run("INSERT INTO users (email) VALUES (?)", ["ada@x.com"]);
  db.run("INSERT INTO users (email) VALUES (?)", ["grace@x.com"]);
  db.run("INSERT INTO posts (title, author_id) VALUES (?, ?)", ["hi", 1]);
  return {
    _db: db,
    _config: {
      url: ":memory:",
      schema: {
        users: {
          name: "users",
          columns: {
            id: { type: "integer", primaryKey: true, autoIncrement: true },
            email: { type: "text", notNull: true, unique: true },
          },
        },
        posts: {
          name: "posts",
          columns: {
            id: { type: "integer", primaryKey: true, autoIncrement: true },
            title: { type: "text", notNull: true },
            author_id: { type: "integer" },
          },
        },
      },
    },
  };
}

// ---------------------------------------------------------------------------
// PRD-30 Task 1: DB introspection
// ---------------------------------------------------------------------------
describe("collectSchema()", () => {
  it("returns tables with columns, flags, and live row counts", () => {
    const schema = collectSchema(makeDb());
    const users = schema.tables.find((t) => t.name === "users");
    expect(users).toBeDefined();
    expect(users!.rowCount).toBe(2);
    const email = users!.columns.find((c) => c.name === "email");
    expect(email).toMatchObject({ type: "text", notNull: true, unique: true });
    const id = users!.columns.find((c) => c.name === "id");
    expect(id!.primaryKey).toBe(true);
  });

  it("reads real foreign-key edges from PRAGMA", () => {
    const schema = collectSchema(makeDb());
    expect(schema.fkEdges).toContainEqual({
      from: "posts",
      to: "users",
      column: "author_id",
      references: "id",
    });
  });

  it("excludes internal tables", () => {
    const db = makeDb();
    db._db.exec(
      "CREATE TABLE _migrations (id INTEGER PRIMARY KEY, filename TEXT, applied_at TEXT)",
    );
    const schema = collectSchema(db);
    expect(schema.tables.find((t) => t.name === "_migrations")).toBeUndefined();
  });
});

describe("runQuery()", () => {
  it("runs a SELECT and returns columns + rows + timing", () => {
    const result = runQuery(makeDb(), "SELECT email FROM users ORDER BY id", {});
    expect(result.error).toBeUndefined();
    expect(result.columns).toContain("email");
    expect(result.rows).toHaveLength(2);
    expect(typeof result.durationMs).toBe("number");
  });

  it("rejects non-read statements unless dangerousWrite is set", () => {
    const rejected = runQuery(makeDb(), "DELETE FROM users", {});
    expect(rejected.error).toBeTruthy();
    expect(rejected.rows).toBeUndefined();
  });

  it("allows a write when dangerousWrite is true", () => {
    const db = makeDb();
    const result = runQuery(db, "DELETE FROM posts", { dangerousWrite: true });
    expect(result.error).toBeUndefined();
    expect(collectSchema(db).tables.find((t) => t.name === "posts")!.rowCount).toBe(0);
  });
});

describe("listMigrations()", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "fast-mig-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("marks migrations applied vs pending and detects .down.sql", () => {
    writeFileSync(join(dir, "001_init.sql"), "CREATE TABLE a (id INTEGER);");
    writeFileSync(join(dir, "001_init.down.sql"), "DROP TABLE a;");
    writeFileSync(join(dir, "002_more.sql"), "CREATE TABLE b (id INTEGER);");

    const db = makeDb();
    db._db.exec(
      "CREATE TABLE _migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, filename TEXT NOT NULL UNIQUE, applied_at TEXT NOT NULL)",
    );
    db._db.run("INSERT INTO _migrations (filename, applied_at) VALUES (?, ?)", [
      "001_init.sql",
      "2026-01-01T00:00:00.000Z",
    ]);

    const migrations = listMigrations(dir, db);
    const init = migrations.find((m) => m.filename === "001_init.sql");
    const more = migrations.find((m) => m.filename === "002_more.sql");
    expect(init).toMatchObject({ status: "applied", hasDown: true });
    expect(init!.appliedAt).toBe("2026-01-01T00:00:00.000Z");
    expect(more).toMatchObject({ status: "pending", hasDown: false });
  });

  it("returns an empty list when the migrations dir does not exist", () => {
    expect(listMigrations(join(dir, "nope"), makeDb())).toEqual([]);
  });
});

import { describe, expect, it } from "bun:test";

import {
  and,
  boolean,
  createDb,
  eq,
  integer,
  or,
  pgTable,
  primaryKey,
  real,
  relations,
  sql,
  sqliteTable,
  text,
  timestamp,
} from "../src/index";

// ---------------------------------------------------------------------------
// Task 4: Schema helper re-exports
// ---------------------------------------------------------------------------

describe("fast/db — schema helper re-exports", () => {
  it("exports sqliteTable constructor", () => {
    expect(typeof sqliteTable).toBe("function");
  });

  it("exports pgTable constructor", () => {
    expect(typeof pgTable).toBe("function");
  });

  it("exports column helpers: text, integer, real", () => {
    expect(typeof text).toBe("function");
    expect(typeof integer).toBe("function");
    expect(typeof real).toBe("function");
  });

  it("exports boolean and timestamp for Postgres schemas", () => {
    expect(typeof boolean).toBe("function");
    expect(typeof timestamp).toBe("function");
  });

  it("exports constraint helpers: primaryKey", () => {
    expect(typeof primaryKey).toBe("function");
  });

  it("exports relations", () => {
    expect(typeof relations).toBe("function");
  });

  it("exports query operators: eq, and, or, sql", () => {
    expect(typeof eq).toBe("function");
    expect(typeof and).toBe("function");
    expect(typeof or).toBe("function");
    expect(typeof sql).toBe("function");
  });

  it("schema definitions compile and produce valid table objects", () => {
    const posts = sqliteTable("posts", {
      id: integer("id").primaryKey(),
      title: text("title").notNull(),
      content: text("content"),
    });

    expect(posts).toBeDefined();
    // Drizzle tables expose their column definitions
    expect(posts.id).toBeDefined();
    expect(posts.title).toBeDefined();
  });

  it("createDb works with schema defined using fast/db helpers", () => {
    const notes = sqliteTable("notes", {
      id: integer("id").primaryKey(),
      body: text("body").notNull(),
    });

    const db = createDb({ adapter: "sqlite", schema: { notes } });
    expect(db).toBeDefined();
    expect(db.query).toBeDefined();
  });
});

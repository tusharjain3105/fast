import { join } from "node:path";

import { column, createDb, table } from "@fast/core/server";

import { applyMigrations } from "./migrate";

// Fast Studio's Database panel and the `fast db:*` commands read this shape.
// The column declarations mirror migrations/*.sql; the SQL files are the source
// of truth for constraints and indexes that this DSL cannot express.
const db = createDb({
  url: process.env.DATABASE_URL ?? join(import.meta.dir, "app.db"),
  schema: {
    users: table("users", {
      id: column.integer().primaryKey().autoIncrement(),
      handle: column.text().notNull(),
      email: column.text().notNull(),
      displayName: column.text().notNull(),
      bio: column.text().notNull(),
      passwordHash: column.text().notNull(),
      role: column.text().notNull(),
      bannedAt: column.text(),
      createdAt: column.text().notNull(),
    }),
    riffs: table("riffs", {
      id: column.integer().primaryKey().autoIncrement(),
      authorId: column.integer().notNull(),
      body: column.text().notNull(),
      parentId: column.integer(),
      quotedId: column.integer(),
      createdAt: column.text().notNull(),
      editedAt: column.text(),
      deletedAt: column.text(),
    }),
    hashtags: table("hashtags", {
      id: column.integer().primaryKey().autoIncrement(),
      tag: column.text().notNull().unique(),
      createdAt: column.text().notNull(),
    }),
    reactions: table("reactions", {
      id: column.integer().primaryKey().autoIncrement(),
      riffId: column.integer().notNull(),
      userId: column.integer().notNull(),
      kind: column.text().notNull(),
      createdAt: column.text().notNull(),
    }),
  },
});

// Guarded because this module reaches the client bundle: a page imports a
// loader, the loader imports the database. The bun:sqlite stub makes these
// calls harmless in a browser, but reading the migrations directory off a
// stubbed fs is work with no purpose there.
if (typeof window === "undefined") {
  // Same reasoning as openDatabase(): these pragmas are per-connection, and the
  // cascade rules in the schema are inert without foreign_keys.
  db._db.run("PRAGMA foreign_keys = ON");
  db._db.run("PRAGMA journal_mode = WAL");
  db._db.run("PRAGMA busy_timeout = 5000");
  applyMigrations(db._db);
}

export default db;

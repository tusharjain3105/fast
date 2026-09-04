import { Database } from "bun:sqlite";
import fs from "node:fs";
import { join } from "node:path";

const MIGRATIONS_DIR = join(import.meta.dir, "migrations");

export interface AppliedMigration {
  name: string;
  appliedAt: string;
}

/**
 * Applies every `.sql` migration that has not run yet, in filename order.
 *
 * Each file runs inside a transaction and its name is recorded in the same
 * transaction, so a migration that throws halfway leaves no partial schema and
 * no bookkeeping row claiming it succeeded.
 */
export function applyMigrations(database: Database): AppliedMigration[] {
  database.run(`
    CREATE TABLE IF NOT EXISTS _migrations (
      name       TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    )
  `);

  const done = new Set(
    (database.query("SELECT name FROM _migrations").all() as { name: string }[]).map((r) => r.name),
  );

  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql") && !f.endsWith(".down.sql"))
    .sort();

  const applied: AppliedMigration[] = [];
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = fs.readFileSync(join(MIGRATIONS_DIR, file), "utf8");
    const appliedAt = new Date().toISOString();
    // bun:sqlite's transaction() rolls back if the callback throws.
    database.transaction(() => {
      database.run(sql);
      database.run("INSERT INTO _migrations (name, applied_at) VALUES (?, ?)", [file, appliedAt]);
    })();
    applied.push({ name: file, appliedAt });
  }
  return applied;
}

/**
 * Opens a database with the schema applied and the pragmas this app relies on.
 *
 * `foreign_keys` is off by default in SQLite and is per-connection, not stored
 * in the file, so every connection has to turn it on or the ON DELETE CASCADE
 * rules in the schema silently do nothing.
 */
export function openDatabase(url: string): Database {
  const database = new Database(url);
  database.run("PRAGMA foreign_keys = ON");
  // WAL lets readers work while a writer holds the file, which is what keeps
  // SSE streams from blocking on someone posting. Meaningless for :memory:.
  if (url !== ":memory:") database.run("PRAGMA journal_mode = WAL");
  database.run("PRAGMA busy_timeout = 5000");
  applyMigrations(database);
  return database;
}

if (import.meta.main) {
  const url = process.env.DATABASE_URL ?? join(import.meta.dir, "app.db");
  const database = openDatabase(url);
  const rows = database.query("SELECT name FROM _migrations ORDER BY name").all() as {
    name: string;
  }[];
  console.log(`riffline: ${url}`);
  for (const row of rows) console.log(`  applied ${row.name}`);
}

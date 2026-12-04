import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

import type { ColumnReference, DbInstance, TableDef } from "@fast/core/server";
import kleur from "kleur";

import {
  columnChecks,
  columnDefault,
  columnSQL,
  createTableSQL,
  foreignKeyAction,
  quoteIdentifier,
} from "../../core/src/server/db-ddl";
import { isSqlFragment } from "../../core/src/server/sql-fragment";

// ---------------------------------------------------------------------------
// CLIError — user-facing errors that map to a specific exit code.
// The CLI top-level catches these and calls process.exit(exitCode).
// ---------------------------------------------------------------------------

export class CLIError extends Error {
  constructor(
    message: string,
    public readonly exitCode: number = 1,
  ) {
    super(message);
    this.name = "CLIError";
  }
}

// ---------------------------------------------------------------------------
// Schema helpers — generate SQL DDL from TableDef, apply to SQLite
// ---------------------------------------------------------------------------

const MIGRATION_ROUTE =
  "Write a migration in db/migrations/ (rebuild the table: create the new one, copy the rows, " +
  "drop the old, rename) and apply it with `fast db:migrate`.";

// Compares CHECKs as SQLite would read them: string literals exactly, everything else without
// identifier quotes, case or layout, so a hand-written equivalent of Fast's CHECK matches it.
export function normalizeSQL(text: string): string {
  const quoted: string[] = [];
  const outside = text.replace(/'(?:[^']|'')*'/g, (literal) => {
    quoted.push(literal);
    return `\u0000${quoted.length - 1}\u0000`;
  });
  return outside
    .toLowerCase()
    .replace(/["`[\]]/g, "")
    .replace(/\s+/g, " ")
    .replace(/ ?([(),]) ?/g, "$1")
    .trim()
    .replace(/\u0000(\d+)\u0000/g, (_match, index: string) => quoted[Number(index)] ?? "");
}

interface ForeignKeyRow {
  from: string;
  table: string;
  to: string;
  on_update: string;
  on_delete: string;
}

function hasForeignKey(rows: ForeignKeyRow[], column: string, reference: ColumnReference): boolean {
  return rows.some(
    (row) =>
      row.from === column &&
      row.table === reference.table &&
      row.to === reference.column &&
      row.on_delete === foreignKeyAction(reference.onDelete) &&
      row.on_update === foreignKeyAction(reference.onUpdate),
  );
}

// What db:push would do to an existing table, or why SQLite cannot do it in place.
function planExistingTable(
  db: Database,
  tableDef: TableDef,
  existing: Set<string>,
): {
  statements: string[];
  refusals: string[];
  warnings: string[];
} {
  const statements: string[] = [];
  const refusals: string[] = [];
  const warnings: string[] = [];
  const table = quoteIdentifier(tableDef.name);
  const foreignKeys = db.query(`PRAGMA foreign_key_list(${table})`).all() as ForeignKeyRow[];
  const createSQL =
    (
      db
        .query("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(tableDef.name) as { sql: string } | null
    )?.sql ?? "";
  const normalizedCreateSQL = normalizeSQL(createSQL);

  for (const [name, def] of Object.entries(tableDef.columns)) {
    const where = `"${tableDef.name}"."${name}"`;
    if (!existing.has(name)) {
      const value = columnDefault(def);
      if (def.references !== undefined) {
        refusals.push(
          `${where}: db:push cannot add a foreign key to the existing table "${tableDef.name}" ` +
            `(SQLite has no ALTER TABLE for it).`,
        );
      } else if (value !== undefined && isSqlFragment(value)) {
        const expression = def.default === undefined ? "a generated uuid" : value.text;
        refusals.push(
          `${where}: db:push cannot add a column with an expression default (${expression}) to ` +
            `the existing table "${tableDef.name}"; SQLite only adds constant defaults.`,
        );
      } else {
        statements.push(`ALTER TABLE ${table} ADD COLUMN ${columnSQL(name, def)}`);
      }
      continue;
    }
    if (def.references !== undefined && !hasForeignKey(foreignKeys, name, def.references)) {
      refusals.push(
        `${where}: db:push cannot add or change a foreign key on the existing table ` +
          `"${tableDef.name}" (SQLite has no ALTER TABLE for it).`,
      );
    }
    // Column-level or table-level: either way the CHECK is in the table's CREATE TABLE text.
    const missing = columnChecks(name, def).filter(
      (check) => !normalizedCreateSQL.includes(normalizeSQL(check)),
    );
    if (missing.length > 0) {
      // The rows are already there; refusing would block every later push for a constraint the
      // app can add when it chooses, so this only warns.
      warnings.push(
        `${where}: ${missing.join(", ")} is not on the existing table "${tableDef.name}", so ` +
          `SQLite does not enforce it (db:push cannot add constraints). ${MIGRATION_ROUTE}`,
      );
    }
  }
  return { statements, refusals, warnings };
}

// applySchema — diffing CREATE TABLE / ALTER TABLE against the live SQLite schema.
// New tables are created. New columns on existing tables are added via ALTER TABLE.
// A change SQLite cannot make in place (a foreign key, an expression default on a new column) is
// refused before anything runs; a declared CHECK missing from an existing column is returned as a
// warning. Column changes and deletions are left to migrations.
export function applySchema(db: Database, schema: Record<string, TableDef>): string[] {
  const statements: string[] = [];
  const refusals: string[] = [];
  const warnings: string[] = [];
  try {
    for (const tableDef of Object.values(schema)) {
      const existing = db.query(`PRAGMA table_info(${quoteIdentifier(tableDef.name)})`).all() as {
        name: string;
      }[];
      if (existing.length === 0) {
        statements.push(createTableSQL(tableDef));
        continue;
      }
      const plan = planExistingTable(db, tableDef, new Set(existing.map((row) => row.name)));
      statements.push(...plan.statements);
      refusals.push(...plan.refusals);
      warnings.push(...plan.warnings);
    }
  } catch (err) {
    // A bad default in the schema is the developer's to fix, reported like any other CLI error.
    if (err instanceof Error && /finite number/.test(err.message)) throw new CLIError(err.message);
    throw err;
  }
  if (refusals.length > 0) {
    throw new CLIError(`${refusals.join("\n")}\n${MIGRATION_ROUTE}`);
  }
  // All or nothing: a statement SQLite rejects at run time leaves the database as it was.
  db.transaction(() => {
    for (const statement of statements) db.exec(statement);
  })();
  return warnings;
}

// ---------------------------------------------------------------------------
// db:push
// ---------------------------------------------------------------------------

export async function dbPush(opts: {
  projectRoot: string;
  // dbInstance may be injected directly (e.g. in tests) to skip loading db/index.ts
  dbInstance?: DbInstance;
}): Promise<void> {
  // Refuse to run in production — could cause destructive data loss.
  if (process.env.NODE_ENV === "production") {
    throw new CLIError(
      "db:push is not allowed in production. Use `bunx fast db:migrate` to apply changes safely.",
    );
  }

  let dbInstance = opts.dbInstance;

  if (!dbInstance) {
    const configPath = join(opts.projectRoot, "db", "index.ts");
    if (!existsSync(configPath)) {
      throw new CLIError(`db/index.ts not found in ${opts.projectRoot}`);
    }
    const mod = await import(configPath);
    dbInstance = mod.default as DbInstance;
  }

  if (!dbInstance?._config?.schema) {
    throw new CLIError("db/index.ts must export a createDb() instance with a schema");
  }

  const tableCount = Object.keys(dbInstance._config.schema).length;
  console.log(kleur.blue(`Applying schema (${tableCount} table(s))...`));
  const warnings = applySchema(dbInstance._db, dbInstance._config.schema);
  for (const warning of warnings) console.warn(kleur.yellow(`Warning: ${warning}`));
  console.log(kleur.green("✓ Schema pushed successfully"));
}

// ---------------------------------------------------------------------------
// Migration tracking helpers
// ---------------------------------------------------------------------------

export function ensureMigrationsTable(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT NOT NULL UNIQUE,
      applied_at TEXT NOT NULL
    )
  `);
}

// By numeric prefix, then by name: a string sort runs 0002_x before a legacy 001_init.
// For names of the same width it is the same order as a string sort.
export function compareMigrations(a: string, b: string): number {
  const numberA = Number(/^(\d+)_/.exec(a)?.[1] ?? -1);
  const numberB = Number(/^(\d+)_/.exec(b)?.[1] ?? -1);
  if (numberA !== numberB) return numberA - numberB;
  return a < b ? -1 : a > b ? 1 : 0;
}

export function getAppliedMigrations(db: Database): string[] {
  const rows = db
    .query("SELECT filename FROM _migrations ORDER BY applied_at ASC, id ASC")
    .all() as { filename: string }[];
  return rows.map((r) => r.filename);
}

// ---------------------------------------------------------------------------
// db:migrate
// ---------------------------------------------------------------------------

export const SCHEMA_DRIFT_HINT =
  "db/index.ts has changes the database does not: run `bun run db:push`";

// True when the schema declares a table or column the database lacks. db:migrate runs only the
// SQL files, so a schema edited without a push would otherwise go unnoticed until a query fails.
export function schemaHasDrift(db: Database, schema: Record<string, TableDef>): boolean {
  return Object.values(schema).some((tableDef) => {
    const existing = db.query(`PRAGMA table_info(${quoteIdentifier(tableDef.name)})`).all() as {
      name: string;
    }[];
    if (existing.length === 0) return true;
    const names = new Set(existing.map((row) => row.name));
    return Object.keys(tableDef.columns).some((name) => !names.has(name));
  });
}

export async function dbMigrate(opts: {
  dbPath: string;
  migrationsDir: string;
  // The schema from db/index.ts, when there is one, to point at db:push after migrating.
  schema?: Record<string, TableDef>;
}): Promise<void> {
  if (!existsSync(opts.migrationsDir)) {
    throw new CLIError(`Migrations directory not found: ${opts.migrationsDir}`);
  }

  const db = new Database(opts.dbPath);
  ensureMigrationsTable(db);
  await applyPendingMigrations(db, opts.migrationsDir);
  if (opts.schema !== undefined && schemaHasDrift(db, opts.schema)) {
    console.log(kleur.yellow(SCHEMA_DRIFT_HINT));
  }
}

// A file fresh from db:new holds only a comment. SQLite refuses it with "no valid SQL
// statement"; worse, recording it as applied would skip the SQL written into it later.
function requireStatements(filename: string, sql: string): void {
  // Block comments first: a "--" inside one is not a line comment.
  const withoutComments = sql.replace(/\/\*[\s\S]*?\*\//g, "").replace(/--[^\n]*/g, "");
  if (withoutComments.replace(/[\s;]/g, "") !== "") return;
  throw new CLIError(`${filename} has no SQL yet: write the change in it, then run this again`);
}

async function applyPendingMigrations(db: Database, migrationsDir: string): Promise<void> {
  const applied = new Set(getAppliedMigrations(db));

  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql") && !f.endsWith(".down.sql"))
    .sort(compareMigrations);

  const pending = files.filter((f) => !applied.has(f));

  if (pending.length === 0) {
    console.log(kleur.green("✓ No pending migrations"));
    return;
  }

  for (const filename of pending) {
    const sql = await Bun.file(join(migrationsDir, filename)).text();
    requireStatements(filename, sql);
    // Apply migration and record it inside a single transaction for atomicity.
    db.transaction(() => {
      db.exec(sql);
      db.run("INSERT INTO _migrations (filename, applied_at) VALUES (?, ?)", [
        filename,
        new Date().toISOString(),
      ]);
    })();
    console.log(kleur.green(`✓ Applied: ${filename}`));
  }
}

// ---------------------------------------------------------------------------
// db:new
// ---------------------------------------------------------------------------

const KEBAB_CASE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// The highest NNNN_ prefix in the folder, not the file count: numbers can have gaps, and
// a .down.sql shares its up migration's number.
function nextMigrationNumber(migrationsDir: string): string {
  let highest = 0;
  for (const file of readdirSync(migrationsDir)) {
    const match = /^(\d+)_.*\.sql$/.exec(file);
    if (match !== null) highest = Math.max(highest, Number(match[1]));
  }
  return String(highest + 1).padStart(4, "0");
}

export function dbNew(opts: { projectRoot: string; name: string | undefined }): {
  up: string;
  down: string;
} {
  const { projectRoot, name } = opts;
  if (name === undefined || name === "") {
    throw new CLIError("Usage: fast db:new <name>, a kebab-case name such as add-due-date");
  }
  if (!KEBAB_CASE.test(name)) {
    throw new CLIError(
      `"${name}" is not kebab-case: use lowercase letters, digits and single hyphens, ` +
        "such as add-due-date",
    );
  }
  const dbDir = join(projectRoot, "db");
  if (!existsSync(dbDir)) {
    throw new CLIError(
      `There is no db/ folder in ${projectRoot}: run db:new from an app with a database`,
    );
  }
  const migrationsDir = join(dbDir, "migrations");
  mkdirSync(migrationsDir, { recursive: true });
  const stem = `${nextMigrationNumber(migrationsDir)}_${name}`;
  const up = join(migrationsDir, `${stem}.sql`);
  const down = join(migrationsDir, `${stem}.down.sql`);
  // "wx": an existing file is never overwritten, whatever the numbering decided.
  writeFileSync(up, `-- ${stem}: applied by \`fast db:migrate\`. Keep db/index.ts in step.\n`, {
    flag: "wx",
  });
  writeFileSync(down, `-- ${stem}: run by \`fast db:rollback\` to undo ${stem}.sql.\n`, {
    flag: "wx",
  });
  console.log(kleur.green(`✓ Created ${relative(projectRoot, up)}`));
  console.log(kleur.green(`✓ Created ${relative(projectRoot, down)}`));
  return { up, down };
}

// ---------------------------------------------------------------------------
// db:rollback
// ---------------------------------------------------------------------------

export async function dbRollback(opts: { dbPath: string; migrationsDir: string }): Promise<void> {
  const db = new Database(opts.dbPath);
  ensureMigrationsTable(db);

  const applied = getAppliedMigrations(db);
  if (applied.length === 0) {
    throw new CLIError("No migrations recorded in _migrations — nothing to roll back");
  }

  const last = applied[applied.length - 1];
  // Down migration file: same stem as the up migration with .down.sql suffix.
  const downFile = last.replace(/\.sql$/, ".down.sql");
  const downPath = join(opts.migrationsDir, downFile);

  if (!existsSync(downPath)) {
    throw new CLIError(`Down migration not found for: ${last} (expected ${downFile})`);
  }

  const sql = await Bun.file(downPath).text();
  requireStatements(downFile, sql);
  db.transaction(() => {
    db.exec(sql);
    db.run("DELETE FROM _migrations WHERE filename = ?", [last]);
  })();

  console.log(kleur.green(`✓ Rolled back: ${last}`));
}

// ---------------------------------------------------------------------------
// db:seed
// ---------------------------------------------------------------------------

export async function dbSeed(opts: {
  projectRoot: string;
  reset: boolean;
  dbInstance?: DbInstance;
}): Promise<void> {
  const seedPath = join(opts.projectRoot, "db", "seed.ts");
  if (!existsSync(seedPath)) {
    throw new CLIError("db/seed.ts not found — create a seed file to use db:seed");
  }

  let dbInstance = opts.dbInstance;

  if (!dbInstance) {
    const configPath = join(opts.projectRoot, "db", "index.ts");
    if (!existsSync(configPath)) {
      throw new CLIError(`db/index.ts not found in ${opts.projectRoot}`);
    }
    const mod = await import(configPath);
    dbInstance = mod.default as DbInstance;
  }

  const db = dbInstance._db;

  if (opts.reset) {
    const tables = db
      .query(
        `SELECT name FROM sqlite_master
         WHERE type = 'table'
           AND name NOT LIKE 'sqlite_%'
           AND name != '_migrations'`,
      )
      .all() as { name: string }[];

    // Disable FK constraints during bulk-delete so order does not matter.
    db.exec("PRAGMA foreign_keys = OFF");
    for (const { name } of tables) {
      db.exec(`DELETE FROM "${name}"`);
    }
    // Without this, AUTOINCREMENT ids carry on from the old rows, and a seed
    // that links rows by id (a comment on article 1) points at nothing.
    const hasSequence = db
      .query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sqlite_sequence'")
      .get();
    if (hasSequence !== null) db.exec("DELETE FROM sqlite_sequence");
    db.exec("PRAGMA foreign_keys = ON");

    console.log(kleur.yellow(`✓ Reset: cleared ${tables.length} table(s)`));
  }

  const { default: seedFn } = (await import(seedPath)) as {
    default: (db: Database) => Promise<void> | void;
  };

  if (typeof seedFn !== "function") {
    throw new CLIError("db/seed.ts must export a default function");
  }

  await seedFn(db);
  console.log(kleur.green("✓ Seeding complete"));
}

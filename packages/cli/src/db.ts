import { Database } from "bun:sqlite";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import type { ColumnDef, DbInstance, TableDef } from "@fast/core/server";
import kleur from "kleur";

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

function buildColumnSQL(name: string, def: ColumnDef): string {
  let sql = `"${name}" ${def.type.toUpperCase()}`;
  if (def.primaryKey) sql += " PRIMARY KEY";
  // AUTOINCREMENT only valid after PRIMARY KEY on integer columns in SQLite
  if (def.autoIncrement && def.primaryKey) sql += " AUTOINCREMENT";
  if (def.notNull && !def.primaryKey) sql += " NOT NULL";
  if (def.unique && !def.primaryKey) sql += " UNIQUE";
  return sql;
}

// applySchema — diffing CREATE TABLE / ALTER TABLE against the live SQLite schema.
// New tables are created. New columns on existing tables are added via ALTER TABLE.
// Column modifications and deletions are out of scope for db:push (use migrations).
export function applySchema(db: Database, schema: Record<string, TableDef>): void {
  for (const tableDef of Object.values(schema)) {
    const existing = db.query(`PRAGMA table_info("${tableDef.name}")`).all() as { name: string }[];

    if (existing.length === 0) {
      // Table does not exist — create it from scratch.
      const colDefs = Object.entries(tableDef.columns)
        .map(([name, def]) => buildColumnSQL(name, def))
        .join(", ");
      db.exec(`CREATE TABLE "${tableDef.name}" (${colDefs})`);
    } else {
      // Table exists — add any columns that are missing.
      const existingCols = new Set(existing.map((r) => r.name));
      for (const [name, def] of Object.entries(tableDef.columns)) {
        if (!existingCols.has(name)) {
          db.exec(`ALTER TABLE "${tableDef.name}" ADD COLUMN ${buildColumnSQL(name, def)}`);
        }
      }
    }
  }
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
  applySchema(dbInstance._db, dbInstance._config.schema);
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

export function getAppliedMigrations(db: Database): string[] {
  const rows = db
    .query("SELECT filename FROM _migrations ORDER BY applied_at ASC, id ASC")
    .all() as { filename: string }[];
  return rows.map((r) => r.filename);
}

// ---------------------------------------------------------------------------
// db:migrate
// ---------------------------------------------------------------------------

export async function dbMigrate(opts: { dbPath: string; migrationsDir: string }): Promise<void> {
  if (!existsSync(opts.migrationsDir)) {
    throw new CLIError(`Migrations directory not found: ${opts.migrationsDir}`);
  }

  const db = new Database(opts.dbPath);
  ensureMigrationsTable(db);

  const applied = new Set(getAppliedMigrations(db));

  // Read all up-migration SQL files, sorted lexicographically (ascending filename).
  const files = readdirSync(opts.migrationsDir)
    .filter((f) => f.endsWith(".sql") && !f.endsWith(".down.sql"))
    .sort();

  const pending = files.filter((f) => !applied.has(f));

  if (pending.length === 0) {
    console.log(kleur.green("✓ No pending migrations"));
    return;
  }

  for (const filename of pending) {
    const sql = await Bun.file(join(opts.migrationsDir, filename)).text();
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

// ---------------------------------------------------------------------------
// db:studio
// ---------------------------------------------------------------------------

export type SpawnFn = (args: string[]) => { exited: Promise<number> };
export type OpenBrowserFn = (url: string) => void;

const defaultSpawn: SpawnFn = (args) =>
  Bun.spawn(args, { stdio: ["inherit", "inherit", "inherit"] });

const defaultOpenBrowser: OpenBrowserFn = (url) => {
  const opener =
    process.platform === "win32" ? "start" : process.platform === "darwin" ? "open" : "xdg-open";
  Bun.spawn([opener, url], { stdio: ["ignore", "ignore", "ignore"] });
};

export async function dbStudio(
  opts: {
    projectRoot: string;
    port: number;
    dbInstance?: DbInstance;
  },
  spawnFn: SpawnFn = defaultSpawn,
  openBrowserFn: OpenBrowserFn = defaultOpenBrowser,
): Promise<void> {
  let dbInstance = opts.dbInstance;

  if (!dbInstance) {
    const configPath = join(opts.projectRoot, "db", "index.ts");
    if (!existsSync(configPath)) {
      throw new CLIError(`db/index.ts not found in ${opts.projectRoot}`);
    }
    const mod = await import(configPath);
    dbInstance = mod.default as DbInstance;
  }

  const dbUrl = dbInstance._config.url;
  const studioUrl = `http://localhost:${opts.port}`;

  console.log(kleur.cyan("\n⚡ Fast DB Studio"));
  console.log(kleur.dim(`   URL:      ${studioUrl}`));
  console.log(kleur.dim(`   Database: ${dbUrl}`));
  console.log(kleur.dim("   Press Ctrl+C to stop\n"));

  // Open the browser to the Studio URL.
  openBrowserFn(studioUrl);

  // Spawn the studio process and wait for it to exit (keep-alive until Ctrl+C).
  const proc = spawnFn(["bunx", "drizzle-kit", "studio", `--port=${opts.port}`]);
  await proc.exited;
}

// Database introspection for the Studio Database panel. Pure over an injected
// DbInstance (@fast/core createDb → { _db: bun:sqlite Database, _config }), so it is
// testable with an in-memory database. Reads live row counts and real foreign-key
// relationships straight from SQLite.

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import type { ColumnDef, ColumnReference, DbInstance } from "@fast/core/server";

import { columnDefault, NOW_SQL, UUID_SQL } from "../../../core/src/server/db-ddl";
import { isSqlFragment } from "../../../core/src/server/sql-fragment";
import { compareMigrations, getAppliedMigrations } from "../db";

// Tables Studio never surfaces — internal bookkeeping, not developer data.
function isInternalTable(name: string): boolean {
  return name === "_migrations" || name.startsWith("sqlite_");
}

export interface SchemaColumn {
  name: string;
  /** The SQLite storage type. */
  type: string;
  /** What the column holds: the storage type, or uuid, boolean, timestamp, json or enum. */
  kind: string;
  primaryKey: boolean;
  /** NOT NULL as SQLite gets it: a primary key of the new kinds is never null. */
  notNull: boolean;
  unique: boolean;
  /** The default as the panel shows it: a literal as JSON, `now`, `uuid`, or the SQL expression. */
  default?: string;
  values?: string[];
  onUpdateNow?: boolean;
  references?: ColumnReference;
}
export interface SchemaTable {
  name: string;
  columns: SchemaColumn[];
  rowCount: number;
}
export interface FkEdge {
  from: string; // table with the FK
  to: string; // referenced table
  column: string;
  references: string;
}
export interface SchemaGraph {
  tables: SchemaTable[];
  fkEdges: FkEdge[];
}

function defaultText(def: ColumnDef): string | undefined {
  const value = columnDefault(def);
  if (value === undefined) return undefined;
  if (isSqlFragment(value)) {
    if (value.text === NOW_SQL) return "now";
    if (value.text === UUID_SQL) return "uuid";
    return value.text;
  }
  if (def.kind === "boolean" && typeof value === "number") return value === 0 ? "false" : "true";
  // A json default is stored as its JSON text already.
  if (def.kind === "json" && typeof value === "string") return value;
  return JSON.stringify(value);
}

function panelColumn(name: string, def: ColumnDef): SchemaColumn {
  const primaryKey = def.primaryKey ?? false;
  const column: SchemaColumn = {
    name,
    type: def.type,
    kind: def.kind ?? def.type,
    primaryKey,
    // Mirrors columnSQL: the new kinds' primary keys get NOT NULL, the old kinds' do not.
    notNull: (def.notNull ?? false) || (def.kind !== undefined && primaryKey),
    unique: def.unique ?? false,
  };
  const shown = defaultText(def);
  if (shown !== undefined) column.default = shown;
  if (def.values !== undefined) column.values = [...def.values];
  if (def.onUpdateNow === true) column.onUpdateNow = true;
  if (def.references !== undefined) column.references = { ...def.references };
  return column;
}

export function collectSchema(dbInstance: DbInstance): SchemaGraph {
  const db = dbInstance._db;
  const schema = dbInstance._config.schema ?? {};
  const tables: SchemaTable[] = [];
  const fkEdges: FkEdge[] = [];

  for (const tableDef of Object.values(schema)) {
    if (isInternalTable(tableDef.name)) continue;

    const columns = Object.entries(tableDef.columns).map(([name, def]) => panelColumn(name, def));

    let rowCount = 0;
    try {
      const row = db.query(`SELECT COUNT(*) AS c FROM "${tableDef.name}"`).get() as {
        c: number;
      } | null;
      rowCount = row?.c ?? 0;
    } catch {
      // Table declared in schema but not yet created in the DB — count stays 0.
    }
    tables.push({ name: tableDef.name, columns, rowCount });

    // Real foreign keys from the live database.
    try {
      const fks = db.query(`PRAGMA foreign_key_list("${tableDef.name}")`).all() as Array<{
        table: string;
        from: string;
        to: string;
      }>;
      for (const fk of fks) {
        fkEdges.push({
          from: tableDef.name,
          to: fk.table,
          column: fk.from,
          references: fk.to,
        });
      }
    } catch {
      // No FK pragma support / table absent — skip.
    }
  }

  return { tables, fkEdges };
}

export type MigrationStatus = "applied" | "pending";
export interface MigrationInfo {
  filename: string;
  status: MigrationStatus;
  appliedAt?: string;
  hasDown: boolean;
}

export function listMigrations(migrationsDir: string, dbInstance: DbInstance): MigrationInfo[] {
  if (!existsSync(migrationsDir)) return [];

  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql") && !f.endsWith(".down.sql"))
    .sort(compareMigrations);

  // Build a filename → applied_at map from the _migrations table (if present).
  const appliedAt = new Map<string, string>();
  try {
    getAppliedMigrations(dbInstance._db); // throws if table absent → caught below
    const rows = dbInstance._db
      .query("SELECT filename, applied_at FROM _migrations")
      .all() as Array<{ filename: string; applied_at: string }>;
    for (const r of rows) appliedAt.set(r.filename, r.applied_at);
  } catch {
    // No _migrations table yet — everything is pending.
  }

  return files.map((filename) => ({
    filename,
    status: appliedAt.has(filename) ? "applied" : "pending",
    appliedAt: appliedAt.get(filename),
    hasDown: existsSync(join(migrationsDir, filename.replace(/\.sql$/, ".down.sql"))),
  }));
}

export interface QueryResult {
  columns?: string[];
  rows?: Array<Record<string, unknown>>;
  durationMs?: number;
  error?: string;
}

// Statements safe to run without the dangerousWrite flag.
const READ_ONLY = /^\s*(SELECT|PRAGMA|EXPLAIN|WITH)\b/i;

export function runQuery(
  dbInstance: DbInstance,
  sql: string,
  opts: { dangerousWrite?: boolean },
): QueryResult {
  if (!opts.dangerousWrite && !READ_ONLY.test(sql)) {
    return {
      error: "Only SELECT/PRAGMA/EXPLAIN are allowed. Enable 'dangerous write' to run this.",
    };
  }
  const start = performance.now();
  try {
    const rows = dbInstance._db.query(sql).all() as Array<Record<string, unknown>>;
    const durationMs = Math.round((performance.now() - start) * 100) / 100;
    const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
    return { columns, rows, durationMs };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

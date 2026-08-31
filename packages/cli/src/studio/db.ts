// Database introspection for the Studio Database panel. Pure over an injected
// DbInstance (@fast/core createDb → { _db: bun:sqlite Database, _config }), so it is
// testable with an in-memory database. Reads live row counts and real foreign-key
// relationships straight from SQLite.

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import type { DbInstance } from "@fast/core/server";

import { getAppliedMigrations } from "../db";

// Tables Studio never surfaces — internal bookkeeping, not developer data.
function isInternalTable(name: string): boolean {
  return name === "_migrations" || name.startsWith("sqlite_");
}

export interface SchemaColumn {
  name: string;
  type: string;
  primaryKey: boolean;
  notNull: boolean;
  unique: boolean;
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

export function collectSchema(dbInstance: DbInstance): SchemaGraph {
  const db = dbInstance._db;
  const schema = dbInstance._config.schema ?? {};
  const tables: SchemaTable[] = [];
  const fkEdges: FkEdge[] = [];

  for (const tableDef of Object.values(schema)) {
    if (isInternalTable(tableDef.name)) continue;

    const columns: SchemaColumn[] = Object.entries(tableDef.columns).map(([name, def]) => ({
      name,
      type: def.type,
      primaryKey: def.primaryKey ?? false,
      notNull: def.notNull ?? false,
      unique: def.unique ?? false,
    }));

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
    .sort();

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

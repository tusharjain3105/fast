// SQLite DDL for the table()/column() schema: what db:push creates and adds.

import type { ColumnDef, ColumnReference, TableDef } from "../db";
import { isSqlFragment, quoteLiteral, rawSql } from "./sql-fragment";

/** A random v4 uuid, made by SQLite so a default needs no app code. */
export const UUID_SQL =
  "lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || " +
  "substr(hex(randomblob(2)), 2) || '-' || " +
  "substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || " +
  "hex(randomblob(6)))";

/** The current time as ISO 8601 UTC with milliseconds, the format of Date.toISOString(). */
export const NOW_SQL = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

export function quoteIdentifier(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

function defaultSQL(value: NonNullable<ColumnDef["default"]> | null): string {
  if (value === null) return "NULL";
  if (isSqlFragment(value)) return `(${value.text})`;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error(`A column default must be a finite number, got ${value}`);
    }
    return String(value);
  }
  return quoteLiteral(value);
}

/** The column's effective default: its own, or the uuid a uuid column generates. */
export function columnDefault(def: ColumnDef): ColumnDef["default"] {
  if (def.default !== undefined) return def.default;
  // A reference holds an existing row's id, so it must be given rather than invented.
  if (def.kind === "uuid" && def.references === undefined) return rawSql(UUID_SQL);
  return undefined;
}

/** The CHECK constraints a column carries, each as `CHECK (...)`, in declaration order. */
export function columnChecks(name: string, def: ColumnDef): string[] {
  const column = quoteIdentifier(name);
  const checks: string[] = [];
  if (def.kind === "boolean") checks.push(`CHECK (${column} IN (0, 1))`);
  if (def.kind === "json") checks.push(`CHECK (json_valid(${column}))`);
  if (def.kind === "enum") {
    checks.push(`CHECK (${column} IN (${(def.values ?? []).map(quoteLiteral).join(", ")}))`);
  }
  for (const check of def.checks ?? []) checks.push(`CHECK (${check.text})`);
  return checks;
}

export function columnSQL(name: string, def: ColumnDef): string {
  let sql = `${quoteIdentifier(name)} ${def.type.toUpperCase()}`;
  if (def.primaryKey) sql += " PRIMARY KEY";
  // AUTOINCREMENT only valid after PRIMARY KEY on integer columns in SQLite
  if (def.autoIncrement && def.primaryKey) sql += " AUTOINCREMENT";
  // SQLite lets a non-integer PRIMARY KEY hold NULL; the new kinds close that, the old keep their SQL.
  const notNull =
    def.kind === undefined ? def.notNull && !def.primaryKey : def.notNull || def.primaryKey;
  if (notNull) sql += " NOT NULL";
  if (def.unique && !def.primaryKey) sql += " UNIQUE";
  const value = columnDefault(def);
  if (value !== undefined) sql += ` DEFAULT ${defaultSQL(value)}`;
  for (const check of columnChecks(name, def)) sql += ` ${check}`;
  return sql;
}

const FOREIGN_KEY_ACTIONS: Record<NonNullable<ColumnReference["onDelete"]>, string> = {
  cascade: "CASCADE",
  restrict: "RESTRICT",
  "set null": "SET NULL",
  "set default": "SET DEFAULT",
  "no action": "NO ACTION",
};

/** The SQL action name PRAGMA foreign_key_list reports, NO ACTION when none is given. */
export function foreignKeyAction(action: ColumnReference["onDelete"]): string {
  return action === undefined ? "NO ACTION" : FOREIGN_KEY_ACTIONS[action];
}

export function foreignKeySQL(name: string, reference: ColumnReference): string {
  let sql =
    `FOREIGN KEY (${quoteIdentifier(name)}) REFERENCES ` +
    `${quoteIdentifier(reference.table)} (${quoteIdentifier(reference.column)})`;
  if (reference.onDelete !== undefined) sql += ` ON DELETE ${foreignKeyAction(reference.onDelete)}`;
  if (reference.onUpdate !== undefined) sql += ` ON UPDATE ${foreignKeyAction(reference.onUpdate)}`;
  return sql;
}

export function createTableSQL(table: TableDef): string {
  const parts = Object.entries(table.columns).map(([name, def]) => columnSQL(name, def));
  for (const [name, def] of Object.entries(table.columns)) {
    if (def.references !== undefined) parts.push(foreignKeySQL(name, def.references));
  }
  return `CREATE TABLE ${quoteIdentifier(table.name)} (${parts.join(", ")})`;
}

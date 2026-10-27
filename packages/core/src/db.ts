import { Database } from "bun:sqlite";

import { instrumentSqlite } from "./server/trace-sqlite";

// ---------------------------------------------------------------------------
// Schema definition primitives — used by user projects in db/schema.ts
// ---------------------------------------------------------------------------

export interface ColumnDef {
  type: "integer" | "text" | "real" | "blob";
  primaryKey?: boolean;
  autoIncrement?: boolean;
  notNull?: boolean;
  unique?: boolean;
  /** The value SQLite fills in when an insert leaves the column out. */
  default?: string | number | null;
}

export interface TableDef {
  name: string;
  columns: Record<string, ColumnDef>;
}

// ColumnBuilder wraps a ColumnDef and provides a fluent API for configuring it.
// The builder exposes the mutable `def` so that `table()` can extract it.
export interface ColumnBuilder {
  readonly def: ColumnDef;
  primaryKey(): this;
  autoIncrement(): this;
  notNull(): this;
  unique(): this;
  default(value: string | number | null): this;
}

function makeColumnBuilder(type: ColumnDef["type"]): ColumnBuilder {
  const def: ColumnDef = { type };
  const builder: ColumnBuilder = {
    get def() {
      return def;
    },
    primaryKey() {
      def.primaryKey = true;
      return builder;
    },
    autoIncrement() {
      def.autoIncrement = true;
      return builder;
    },
    notNull() {
      def.notNull = true;
      return builder;
    },
    unique() {
      def.unique = true;
      return builder;
    },
    default(value) {
      def.default = value;
      return builder;
    },
  };
  return builder;
}

// column — factory for each SQLite column type.
// Usage: column.integer().primaryKey().autoIncrement()
export const column = {
  integer: (): ColumnBuilder => makeColumnBuilder("integer"),
  text: (): ColumnBuilder => makeColumnBuilder("text"),
  real: (): ColumnBuilder => makeColumnBuilder("real"),
  blob: (): ColumnBuilder => makeColumnBuilder("blob"),
};

// table — defines a named table with typed columns.
// Accepts either raw ColumnDef objects or ColumnBuilder instances.
export function table(name: string, columns: Record<string, ColumnBuilder | ColumnDef>): TableDef {
  const resolved: Record<string, ColumnDef> = {};
  for (const [key, col] of Object.entries(columns)) {
    // ColumnBuilder has a `.def` property; ColumnDef does not.
    resolved[key] = "def" in col ? (col as ColumnBuilder).def : (col as ColumnDef);
  }
  return { name, columns: resolved };
}

// ---------------------------------------------------------------------------
// DB instance — wraps a Bun SQLite Database with schema metadata
// ---------------------------------------------------------------------------

export interface DbConfig {
  url: string;
  schema?: Record<string, TableDef>;
}

export interface DbInstance {
  readonly _db: Database;
  readonly _config: DbConfig;
}

// createDb — constructs a DbInstance from a config object.
// Used in user projects: `export default createDb({ url: '...', schema })`
export function createDb(config: DbConfig): DbInstance {
  return {
    // Costs one property lookup per call unless a dev server is tracing.
    _db: instrumentSqlite(new Database(config.url)),
    _config: config,
  };
}

import { Database } from "bun:sqlite";

import { NOW_SQL } from "./server/db-ddl";
import {
  type ColumnsOf,
  createSqlRunner,
  createStatementCache,
  createTableApi,
  type SqlRunner,
  type TableApi,
} from "./server/db-table";
import { isSqlFragment, rawSql, sql, type SqlFragment } from "./server/sql-fragment";
import { instrumentSqlite } from "./server/trace-sqlite";

export { isSqlFragment, sql, type SqlFragment };

// ---------------------------------------------------------------------------
// Schema definition primitives — used by user projects in db/schema.ts
// ---------------------------------------------------------------------------

export type ForeignKeyAction = "cascade" | "restrict" | "set null" | "set default" | "no action";

export interface ForeignKeyOptions {
  onDelete?: ForeignKeyAction;
  onUpdate?: ForeignKeyAction;
}

export interface ColumnReference extends ForeignKeyOptions {
  table: string;
  column: string;
}

/** What a column holds beyond its SQLite storage type, for the kinds Fast maps itself. */
export type ColumnKind =
  "integer" | "text" | "real" | "blob" | "uuid" | "boolean" | "timestamp" | "json" | "enum";

export interface ColumnDef {
  /** The SQLite storage type. */
  type: "integer" | "text" | "real" | "blob";
  /** Set for the kinds stored in another type: uuid, boolean, timestamp, json, enum. */
  kind?: Exclude<ColumnKind, "integer" | "text" | "real" | "blob">;
  primaryKey?: boolean;
  autoIncrement?: boolean;
  notNull?: boolean;
  unique?: boolean;
  /** The value SQLite fills in when an insert leaves the column out; an SqlFragment is an expression. */
  default?: string | number | null | SqlFragment;
  /** The allowed values of an enum column. */
  values?: readonly string[];
  /** Set to the current time by the table API on every update. */
  onUpdateNow?: boolean;
  references?: ColumnReference;
  checks?: SqlFragment[];
}

export interface TableDef {
  name: string;
  columns: Record<string, ColumnDef>;
}

type LegacyKind = "integer" | "text" | "real" | "blob";

// Before PRD-162 default() took any string, number or null on every column; those kinds keep that.
type DefaultInput<TKind extends ColumnKind, T> = TKind extends LegacyKind
  ? string | number | null
  : TKind extends "timestamp"
    ? string | Date | null
    : T | null;

// ColumnBuilder wraps a ColumnDef and provides a fluent API for configuring it. Its type
// parameters are what the table API infers rows from: the value type, whether a read is never
// null, whether an insert may leave the column out, and the column kind.
export interface ColumnBuilder<
  T = unknown,
  TNotNull extends boolean = boolean,
  THasDefault extends boolean = boolean,
  TKind extends ColumnKind = ColumnKind,
> {
  readonly def: ColumnDef;
  /** Type-only, never set: the parameters the table API reads rows and inserts from. */
  readonly _type?: { value: T; notNull: TNotNull; hasDefault: THasDefault; kind: TKind };
  primaryKey(): ColumnBuilder<T, true, TKind extends "integer" ? true : THasDefault, TKind>;
  autoIncrement(): ColumnBuilder<T, TNotNull, true, TKind>;
  notNull(): ColumnBuilder<T, true, THasDefault, TKind>;
  unique(): ColumnBuilder<T, TNotNull, THasDefault, TKind>;
  default(value: DefaultInput<TKind, T> | SqlFragment): ColumnBuilder<T, TNotNull, true, TKind>;
  defaultNow(
    this: ColumnBuilder<T, TNotNull, THasDefault, "timestamp">,
  ): ColumnBuilder<T, TNotNull, true, TKind>;
  onUpdateNow(
    this: ColumnBuilder<T, TNotNull, THasDefault, "timestamp">,
  ): ColumnBuilder<T, TNotNull, THasDefault, TKind>;
  // A reference is given on insert, so a uuid that references another table loses its generated default.
  references(
    target: ColumnBuilder | ColumnDef,
    options?: ForeignKeyOptions,
  ): ColumnBuilder<T, TNotNull, TKind extends "uuid" ? false : THasDefault, TKind>;
  check(condition: SqlFragment): ColumnBuilder<T, TNotNull, THasDefault, TKind>;
}

// The table and column each def was declared under, so references() can name its target.
const columnOwners = new WeakMap<ColumnDef, { table: string; column: string }>();

function toDefault(def: ColumnDef, value: unknown): ColumnDef["default"] {
  if (value === null || isSqlFragment(value)) return value;
  if (def.kind === "boolean") return value ? 1 : 0;
  if (def.kind === "json") return JSON.stringify(value);
  if (value instanceof Date) return value.toISOString();
  if (def.kind === "enum" && !def.values?.includes(String(value))) {
    throw new Error(
      `column.enum(): default ${JSON.stringify(value)} is not one of ${JSON.stringify(def.values)}`,
    );
  }
  return value as string | number;
}

function makeColumnBuilder<T, TKind extends ColumnKind>(
  def: ColumnDef,
): ColumnBuilder<T, false, TKind extends "uuid" ? true : false, TKind> {
  // One object for every step of the chain; the type parameters only narrow what it reports.
  const builder = {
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
    default(value: unknown) {
      def.default = toDefault(def, value);
      return builder;
    },
    defaultNow() {
      def.default = rawSql(NOW_SQL);
      return builder;
    },
    onUpdateNow() {
      def.onUpdateNow = true;
      return builder;
    },
    references(target: ColumnBuilder | ColumnDef, options: ForeignKeyOptions = {}) {
      const targetDef = "def" in target ? target.def : target;
      const owner = columnOwners.get(targetDef);
      if (owner === undefined) {
        throw new Error("references() takes a column of a table() declared before this one");
      }
      if (!targetDef.primaryKey && !targetDef.unique) {
        throw new Error(
          `references(): "${owner.table}"."${owner.column}" is neither a primary key nor unique, ` +
            "so SQLite cannot use it as a foreign key target",
        );
      }
      def.references = { table: owner.table, column: owner.column, ...options };
      return builder;
    },
    check(condition: unknown) {
      if (!isSqlFragment(condition)) throw new Error("check() takes an sql`...` fragment");
      def.checks = [...(def.checks ?? []), condition];
      return builder;
    },
  };
  return builder as unknown as ColumnBuilder<T, false, TKind extends "uuid" ? true : false, TKind>;
}

// column — factory for each column type.
// Usage: column.integer().primaryKey().autoIncrement()
export const column = {
  integer: (): ColumnBuilder<number, false, false, "integer"> =>
    makeColumnBuilder({ type: "integer" }),
  text: (): ColumnBuilder<string, false, false, "text"> => makeColumnBuilder({ type: "text" }),
  real: (): ColumnBuilder<number, false, false, "real"> => makeColumnBuilder({ type: "real" }),
  blob: (): ColumnBuilder<Uint8Array, false, false, "blob"> => makeColumnBuilder({ type: "blob" }),
  uuid: (): ColumnBuilder<string, false, true, "uuid"> =>
    makeColumnBuilder({ type: "text", kind: "uuid" }),
  boolean: (): ColumnBuilder<boolean, false, false, "boolean"> =>
    makeColumnBuilder({ type: "integer", kind: "boolean" }),
  timestamp: (): ColumnBuilder<string, false, false, "timestamp"> =>
    makeColumnBuilder({ type: "text", kind: "timestamp" }),
  json: <T = unknown>(): ColumnBuilder<T, false, false, "json"> =>
    makeColumnBuilder({ type: "text", kind: "json" }),
  enum: <const TValues extends readonly string[]>(
    values: TValues,
  ): ColumnBuilder<TValues[number], false, false, "enum"> => {
    if (values.length === 0) throw new Error("column.enum() needs at least one value");
    return makeColumnBuilder({ type: "text", kind: "enum", values: [...values] });
  },
};

export type TableColumns = Record<string, ColumnBuilder | ColumnDef>;

/** Type-only key carrying a table's declared columns, so rows can be inferred from it. */
export declare const TABLE_COLUMNS: unique symbol;

/** A table: its name and column defs, plus each column by name for `.references()`. */
export type Table<TColumns extends TableColumns = TableColumns> = TableDef & {
  readonly [K in Exclude<keyof TColumns, keyof TableDef>]: TColumns[K];
} & { readonly [TABLE_COLUMNS]?: TColumns };

// table — defines a named table with typed columns.
// Accepts either raw ColumnDef objects or ColumnBuilder instances.
export function table<TColumns extends TableColumns>(
  name: string,
  columns: TColumns,
): Table<TColumns> {
  const resolved: Record<string, ColumnDef> = {};
  const result: TableDef = { name, columns: resolved };
  for (const [key, col] of Object.entries(columns)) {
    // ColumnBuilder has a `.def` property; ColumnDef does not.
    const def = "def" in col ? (col as ColumnBuilder).def : (col as ColumnDef);
    resolved[key] = def;
    columnOwners.set(def, { table: name, column: key });
    // Not enumerable, so a TableDef still spreads, serializes and compares as name and columns.
    if (!(key in result)) Object.defineProperty(result, key, { value: col, enumerable: false });
  }
  return result as Table<TColumns>;
}

// ---------------------------------------------------------------------------
// DB instance — wraps a Bun SQLite Database with schema metadata
// ---------------------------------------------------------------------------

export interface DbConfig<TSchema extends Record<string, TableDef> = Record<string, TableDef>> {
  url: string;
  schema?: TSchema;
}

export interface DbInstance {
  readonly _db: Database;
  readonly _config: DbConfig;
}

const RESERVED_KEYS = new Set(["_db", "_config", "sql"]);
type ReservedKey = "_db" | "_config" | "sql";

/** A createDb() result: the instance, db.sql, and db.<key> for each schema table. */
export type Db<TSchema extends Record<string, TableDef> = Record<never, never>> = DbInstance & {
  /** Runs a tagged template with its values bound as parameters; returns plain rows. */
  readonly sql: SqlRunner;
} & (string extends keyof TSchema
    ? Record<never, never>
    : { readonly [K in Exclude<keyof TSchema, ReservedKey>]: TableApi<ColumnsOf<TSchema[K]>> });

// createDb — constructs a DbInstance from a config object.
// Used in user projects: `export default createDb({ url: '...', schema })`
export function createDb<TSchema extends Record<string, TableDef> = Record<never, never>>(
  config: DbConfig<TSchema>,
): Db<TSchema> {
  const database = new Database(config.url);
  // SQLite leaves foreign keys unenforced per connection unless asked; references() relies on it.
  database.exec("PRAGMA foreign_keys = ON");
  // Costs one property lookup per call unless a dev server is tracing.
  const instrumented = instrumentSqlite(database);
  const schema: Record<string, TableDef> = config.schema ?? {};
  const db: Record<string, unknown> = {
    _db: instrumented,
    _config: config,
    sql: createSqlRunner(instrumented),
  };
  // Shared by every table, so the bound is per db.
  const statements = createStatementCache(instrumented);
  for (const [key, def] of Object.entries(schema)) {
    if (RESERVED_KEYS.has(key)) {
      throw new Error(
        `createDb(): the schema key "${key}" is taken by db.${key}; give that table another key`,
      );
    }
    db[key] = createTableApi(instrumented, key, def, schema, statements);
  }
  return db as unknown as Db<TSchema>;
}

// The typed table API (PRD-162): db.<table>.insert/find/update/delete/count on the schema's
// tables, and db.sql for bound raw SQL. Identifiers come only from the schema; every value is a
// bound parameter. Calls are synchronous like bun:sqlite, so they also run inside
// db._db.transaction(); `await` on them works as well.

import type { Database, Statement } from "bun:sqlite";

import type { ColumnBuilder, ColumnDef, TABLE_COLUMNS, TableColumns, TableDef } from "../db";
import { NOW_SQL, quoteIdentifier } from "./db-ddl";

// ---------------------------------------------------------------------------
// Types inferred from the schema
// ---------------------------------------------------------------------------

type StorageValue<TType> = TType extends "integer" | "real"
  ? number
  : TType extends "text"
    ? string
    : TType extends "blob"
      ? Uint8Array
      : unknown;

// What a builder's type-only `_type` records, or the same read off a raw ColumnDef.
type ColumnInfo<TColumn> = TColumn extends { readonly def: ColumnDef }
  ? NonNullable<(TColumn & ColumnBuilder)["_type"]>
  : TColumn extends ColumnDef
    ? {
        value: StorageValue<TColumn["type"]>;
        notNull: TColumn extends { notNull: true } | { primaryKey: true } ? true : false;
        hasDefault: TColumn extends
          { default: unknown } | { autoIncrement: true } | { type: "integer"; primaryKey: true }
          ? true
          : false;
        kind: TColumn["type"];
      }
    : never;

type ReadValue<TColumn> =
  ColumnInfo<TColumn> extends { value: infer V; notNull: infer N }
    ? N extends true
      ? V
      : V | null
    : never;

type WriteBase<TColumn> =
  ColumnInfo<TColumn> extends { value: infer V; kind: infer K }
    ? K extends "timestamp"
      ? V | Date
      : V
    : never;

type WriteValue<TColumn> =
  ColumnInfo<TColumn> extends { notNull: true } ? WriteBase<TColumn> : WriteBase<TColumn> | null;

type RequiredOnInsert<TColumns> = {
  [K in keyof TColumns]: ColumnInfo<TColumns[K]> extends { notNull: true; hasDefault: false }
    ? K
    : never;
}[keyof TColumns];

type Simplify<T> = { [K in keyof T]: T[K] } & {};

/** The columns a table or table API was declared with. */
export type ColumnsOf<T> = T extends { readonly [TABLE_COLUMNS]?: infer C }
  ? unknown extends C
    ? Record<string, ColumnDef>
    : C extends TableColumns
      ? C
      : Record<string, ColumnDef>
  : Record<string, ColumnDef>;

export type Row<TColumns> = { [K in keyof TColumns]: ReadValue<TColumns[K]> };

export type InsertRow<TColumns> = Simplify<
  { [K in RequiredOnInsert<TColumns>]: WriteValue<TColumns[K]> } & {
    [K in Exclude<keyof TColumns, RequiredOnInsert<TColumns>>]?: WriteValue<TColumns[K]>;
  }
>;

export type UpdateRow<TColumns> = { [K in keyof TColumns]?: WriteValue<TColumns[K]> };

/** Column equalities, ANDed: an array means IN, null means IS NULL. */
export type Where<TColumns> = {
  [K in keyof TColumns]?: WriteValue<TColumns[K]> | readonly WriteBase<TColumns[K]>[];
};

export type OrderBy<TColumns> = { [K in keyof TColumns]?: "asc" | "desc" };

export interface FindOptions<TColumns> {
  /** Sort keys in the order given. */
  orderBy?: OrderBy<TColumns>;
  limit?: number;
  offset?: number;
}

/** The rows of a table read back through `db.<table>`. */
export type RowOf<T> = Row<ColumnsOf<T>>;
/** What `db.<table>.insert()` takes: required columns, and the rest optional. */
export type InsertOf<T> = InsertRow<ColumnsOf<T>>;
/** What `db.<table>.update()` takes as its patch. */
export type UpdateOf<T> = UpdateRow<ColumnsOf<T>>;

export interface TableApi<TColumns = Record<string, ColumnDef>> {
  /** Type-only: the columns rows are inferred from. */
  readonly [TABLE_COLUMNS]?: TColumns;
  insert(row: InsertRow<TColumns>): Row<TColumns>;
  /** Inserts in one transaction: every row or none. */
  insertMany(rows: readonly InsertRow<TColumns>[]): Row<TColumns>[];
  find(where?: Where<TColumns> | null, options?: FindOptions<TColumns>): Row<TColumns>[];
  findOne(
    where: Where<TColumns>,
    options?: Pick<FindOptions<TColumns>, "orderBy">,
  ): Row<TColumns> | null;
  /** Returns the changed rows. An empty where is refused: use updateAll(). */
  update(where: Where<TColumns>, patch: UpdateRow<TColumns>): Row<TColumns>[];
  updateAll(patch: UpdateRow<TColumns>): Row<TColumns>[];
  /** Returns how many rows were deleted. An empty where is refused: use deleteAll(). */
  delete(where: Where<TColumns>): number;
  deleteAll(): number;
  count(where?: Where<TColumns> | null): number;
}

export type SqlParam = string | number | bigint | boolean | null | Date | Uint8Array;

/** db.sql`...`: each value is a bound parameter, never SQL text. Returns plain rows. */
export type SqlRunner = <TRow = Record<string, unknown>>(
  strings: TemplateStringsArray,
  ...values: SqlParam[]
) => TRow[];

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export type DbConstraint = "unique" | "primary key" | "not null" | "check" | "foreign key" | "enum";

export interface DbError extends Error {
  readonly table: string;
  /** The column at fault, or null when SQLite does not say and Fast cannot tell. */
  readonly column: string | null;
  readonly constraint: DbConstraint;
}

export function isDbError(value: unknown): value is DbError {
  return (
    value instanceof Error &&
    Object.is(value.name, "DbError") &&
    typeof (value as { constraint?: unknown }).constraint === "string"
  );
}

function dbError(
  message: string,
  fields: { table: string; column: string | null; constraint: DbConstraint },
  cause?: unknown,
): DbError {
  const failure = cause === undefined ? new Error(message) : new Error(message, { cause });
  failure.name = "DbError";
  return Object.assign(failure, fields);
}

const CONSTRAINT_CODES: Record<string, DbConstraint> = {
  SQLITE_CONSTRAINT_UNIQUE: "unique",
  SQLITE_CONSTRAINT_PRIMARYKEY: "primary key",
  SQLITE_CONSTRAINT_NOTNULL: "not null",
  SQLITE_CONSTRAINT_CHECK: "check",
  SQLITE_CONSTRAINT_FOREIGNKEY: "foreign key",
};

function constraintOf(error: unknown): DbConstraint | undefined {
  if (!(error instanceof Error)) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? CONSTRAINT_CODES[code] : undefined;
}

function quotedPair(table: string, column: string): string {
  return `"${table}"."${column}"`;
}

// ---------------------------------------------------------------------------
// The API for one table
// ---------------------------------------------------------------------------

type Written = Record<string, unknown>;
type Loose = Record<string, unknown>;

// A where's statement key, the column and form of each clause, and its bound values.
interface WhereShape {
  key: string;
  names: string[];
  forms: string[];
  params: unknown[];
}

/** The prepared statements one db keeps for its table API; the least recently used goes first. */
export const STATEMENT_CACHE_LIMIT = 256;

const IN_FORM = "\u0001";
const NULL_FORM = "\u0002";
const EQ_FORM = "\u0003";
const ASC_FORM = "\u0004";
const DESC_FORM = "\u0005";

// Sorted, so the same columns in any key order share one statement.
function sortedKeys(record: Record<string, unknown>): string[] {
  return Object.keys(record).sort();
}

export interface StatementCache {
  /** A table's own statements, counted against the db's one bound. */
  forTable(): (key: string, build: () => string) => Statement;
}

interface CachedStatement {
  statement: Statement;
  used: number;
}

/** One per db: a bounded LRU, so unbounded shapes (orderBy combinations) cannot grow it forever. */
export function createStatementCache(
  database: Database,
  limit = STATEMENT_CACHE_LIMIT,
): StatementCache {
  const tables: Map<string, CachedStatement>[] = [];
  let size = 0;
  let tick = 0;
  // A hit only stamps its entry; the scan for the least recent runs on a miss with the cache full.
  function evictOldest(): void {
    let oldest: { table: Map<string, CachedStatement>; key: string } | undefined;
    let oldestUsed = Number.POSITIVE_INFINITY;
    for (const table of tables) {
      for (const [key, entry] of table) {
        if (entry.used >= oldestUsed) continue;
        oldestUsed = entry.used;
        oldest = { table, key };
      }
    }
    if (oldest === undefined) return;
    oldest.table.get(oldest.key)?.statement.finalize();
    oldest.table.delete(oldest.key);
    size--;
  }
  return {
    forTable() {
      const statements = new Map<string, CachedStatement>();
      tables.push(statements);
      return (key, build) => {
        const cached = statements.get(key);
        if (cached !== undefined) {
          cached.used = ++tick;
          return cached.statement;
        }
        if (size >= limit) evictOldest();
        const statement = database.prepare(build());
        statements.set(key, { statement, used: ++tick });
        size++;
        return statement;
      };
    },
  };
}

export function createTableApi(
  database: Database,
  key: string,
  def: TableDef,
  schema: Record<string, TableDef>,
  cache: StatementCache = createStatementCache(database),
): TableApi {
  const columns = def.columns;
  const tableId = quoteIdentifier(def.name);
  const statement = cache.forTable();
  // Only the kinds that change on read; a table without them hands bun's rows back as they are.
  const readMapped = Object.keys(columns).filter(
    (name) => columns[name]?.kind === "boolean" || columns[name]?.kind === "json",
  );
  const readBoolean = readMapped.map((name) => columns[name]?.kind === "boolean");
  const onUpdateNow = Object.keys(columns).filter((name) => columns[name]?.onUpdateNow === true);

  function label(method: string): string {
    return `db.${key}.${method}()`;
  }

  function columnOf(method: string, name: string): ColumnDef {
    const column = Object.hasOwn(columns, name) ? columns[name] : undefined;
    if (column === undefined) {
      throw new Error(`${label(method)}: "${name}" is not a column of "${def.name}"`);
    }
    return column;
  }

  function readRow(row: Loose): Loose {
    for (let index = 0; index < readMapped.length; index++) {
      const name = readMapped[index] as string;
      const value = row[name];
      if (value === null || value === undefined) continue;
      if (readBoolean[index] === true) row[name] = value !== 0 && value !== 0n;
      else if (typeof value === "string") row[name] = JSON.parse(value);
    }
    return row;
  }

  function toTimestamp(method: string, name: string, value: unknown): string {
    const time = value instanceof Date ? value : typeof value === "string" ? new Date(value) : null;
    if (time === null || Number.isNaN(time.getTime())) {
      throw new Error(
        `${label(method)}: ${quotedPair(def.name, name)} takes a Date or an ISO 8601 string, ` +
          `got ${JSON.stringify(String(value))}`,
      );
    }
    return time.toISOString();
  }

  // The value SQLite stores for a column; enums are checked only where a value is written.
  function toStored(method: string, name: string, column: ColumnDef, value: unknown): unknown {
    if (value === null) return null;
    switch (column.kind) {
      case "boolean":
        return typeof value === "boolean" ? (value ? 1 : 0) : value;
      case "json": {
        // JSON.stringify drops functions, symbols and undefined, which would store NULL silently.
        const text = JSON.stringify(value) as string | undefined;
        if (text === undefined) {
          throw new Error(
            `${label(method)}: ${quotedPair(def.name, name)} takes a JSON value, got a ${typeof value}`,
          );
        }
        return text;
      }
      case "timestamp":
        return toTimestamp(method, name, value);
      default:
        return value;
    }
  }

  function checkEnum(method: string, name: string, column: ColumnDef, value: unknown): void {
    if (column.kind !== "enum" || value === null) return;
    const values = column.values ?? [];
    if (values.includes(value as string)) return;
    throw dbError(
      `${label(method)}: ${quotedPair(def.name, name)} must be one of ` +
        `${values.map((entry) => JSON.stringify(entry)).join(", ")}; got ${JSON.stringify(value)}`,
      { table: def.name, column: name, constraint: "enum" },
    );
  }

  function whereShape(method: string, where: Loose | null | undefined): WhereShape {
    const shape: WhereShape = { key: "", names: [], forms: [], params: [] };
    if (where === undefined || where === null) return shape;
    for (const name of sortedKeys(where)) {
      const column = columnOf(method, name);
      const value = where[name];
      if (value === undefined) {
        throw new Error(
          `${label(method)}: where.${name} is undefined; pass null for IS NULL or leave the key out`,
        );
      }
      let form = EQ_FORM;
      if (value === null) {
        form = NULL_FORM;
      } else if (Array.isArray(value)) {
        form = IN_FORM;
        shape.params.push(JSON.stringify(value.map((item) => inValue(method, name, column, item))));
      } else {
        shape.params.push(toStored(method, name, column, value));
      }
      shape.key += name + form;
      shape.names.push(name);
      shape.forms.push(form);
    }
    return shape;
  }

  function inValue(method: string, name: string, column: ColumnDef, item: unknown): unknown {
    if (item === null || item === undefined) {
      throw new Error(`${label(method)}: where.${name} lists null; IN never matches NULL`);
    }
    const stored = toStored(method, name, column, item);
    if (typeof stored === "object" || typeof stored === "bigint") {
      throw new Error(`${label(method)}: where.${name} cannot list a ${typeof item} value`);
    }
    return stored;
  }

  function whereSQL(shape: WhereShape): string {
    const clauses = shape.names.map((name, index) => {
      const id = quoteIdentifier(name);
      const form = shape.forms[index];
      if (form === NULL_FORM) return `${id} IS NULL`;
      // One bound JSON array, so a list of any length reuses one prepared statement.
      if (form === IN_FORM) return `${id} IN (SELECT value FROM json_each(?))`;
      return `${id} = ?`;
    });
    return clauses.length === 0 ? "" : ` WHERE ${clauses.join(" AND ")}`;
  }

  // A constraint failure becomes a DbError naming the table and column; anything else passes.
  function translated(
    method: string,
    error: unknown,
    names?: string[],
    params?: unknown[],
  ): unknown {
    const constraint = constraintOf(error);
    if (constraint === undefined) return error;
    const written: Written | null = names === undefined ? null : {};
    names?.forEach((name, index) => {
      if (written !== null) written[name] = params?.[index];
    });
    return describeFailure(method, constraint, error as Error, written);
  }

  function describeFailure(
    method: string,
    constraint: DbConstraint,
    error: Error,
    written: Written | null,
  ): DbError {
    const detail = error.message.replace(/^[A-Z ]+constraint failed:?\s*/, "");
    if (constraint === "foreign key") return foreignKeyFailure(method, error, written);
    let column: string | null;
    let where: string;
    if (constraint === "check") {
      column = columnInText(detail, written);
      where = column === null ? `"${def.name}"` : quotedPair(def.name, column);
    } else {
      // "t.a" for one column, "t.a, t.b" for a composite index: no single column is at fault.
      const named = detail
        .split(",")
        .map((part) => part.trim())
        .map((part) => (part.startsWith(`${def.name}.`) ? part.slice(def.name.length + 1) : part))
        .filter((name) => name !== "");
      const only = named.length === 1 ? (named[0] as string) : "";
      column = Object.hasOwn(columns, only) ? only : null;
      where =
        named.length === 0
          ? `"${def.name}"`
          : named.map((name) => quotedPair(def.name, name)).join(", ");
    }
    const reason =
      constraint === "not null"
        ? "cannot be null"
        : constraint === "check"
          ? `failed its check (${detail})`
          : "already has a row with this value";
    return dbError(
      `${label(method)}: ${where} ${reason} (${constraint} constraint)`,
      { table: def.name, column, constraint },
      error,
    );
  }

  // SQLite names a failed CHECK by its expression; the column is the one the expression mentions.
  function columnInText(text: string, written: Written | null): string | null {
    const names = Object.keys(columns);
    const ordered = written === null ? names : [...Object.keys(written), ...names];
    for (const name of ordered) {
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      if (new RegExp(`(^|[^A-Za-z0-9_])"?${escaped}"?([^A-Za-z0-9_]|$)`).test(text)) return name;
    }
    return null;
  }

  // SQLite does not say which key failed, so look for the given value its parent lacks.
  function foreignKeyFailure(method: string, error: Error, written: Written | null): DbError {
    for (const [name, value] of Object.entries(written ?? {})) {
      const reference = columns[name]?.references;
      if (reference === undefined || value === null || value === undefined) continue;
      const parent = database
        .prepare(
          `SELECT 1 FROM ${quoteIdentifier(reference.table)} ` +
            `WHERE ${quoteIdentifier(reference.column)} = ? LIMIT 1`,
        )
        .get(value as string);
      if (parent !== null) continue;
      return dbError(
        `${label(method)}: ${quotedPair(def.name, name)} references ` +
          `${quotedPair(reference.table, reference.column)}, which has no row with ` +
          `${JSON.stringify(value)} (foreign key constraint)`,
        { table: def.name, column: name, constraint: "foreign key" },
        error,
      );
    }
    const children: string[] = [];
    for (const other of Object.values(schema)) {
      for (const [name, column] of Object.entries(other.columns)) {
        if (column.references?.table === def.name) children.push(quotedPair(other.name, name));
      }
    }
    const message =
      children.length > 0
        ? `${label(method)}: rows in ${children.join(", ")} still reference this row in ` +
          `"${def.name}" (foreign key constraint)`
        : `${label(method)}: a foreign key on "${def.name}" failed (foreign key constraint)`;
    return dbError(message, { table: def.name, column: null, constraint: "foreign key" }, error);
  }

  // The columns a row or patch sets, in its key order, with the values SQLite stores.
  function collectWrites(
    method: string,
    row: Loose,
    keyStart: string,
  ): { key: string; names: string[]; params: unknown[] } {
    let key = keyStart;
    const names: string[] = [];
    const params: unknown[] = [];
    for (const name of sortedKeys(row)) {
      const value = row[name];
      if (value === undefined) continue;
      const column = columnOf(method, name);
      checkEnum(method, name, column, value);
      key += `${name}\u0000`;
      names.push(name);
      params.push(toStored(method, name, column, value));
    }
    return { key, names, params };
  }

  function insertOne(method: string, row: Loose): Loose {
    const { key, names, params } = collectWrites(method, row, "insert\u0000");
    const prepared = statement(key, () =>
      names.length === 0
        ? `INSERT INTO ${tableId} DEFAULT VALUES RETURNING *`
        : `INSERT INTO ${tableId} (${names.map(quoteIdentifier).join(", ")}) ` +
          `VALUES (${names.map(() => "?").join(", ")}) RETURNING *`,
    );
    try {
      return readRow(prepared.get(...(params as string[])) as Loose);
    } catch (error) {
      throw translated(method, error, names, params);
    }
  }

  // Paging often comes from request input; -1 or null would otherwise mean the whole table.
  function pageNumber(method: string, option: "limit" | "offset", value: unknown): number {
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return value;
    throw new Error(
      `${label(method)}: ${option} must be a non-negative integer, got ${String(value)}` +
        (typeof value === "string" ? " (a string)" : ""),
    );
  }

  function selectRows(
    method: string,
    where: Loose | null | undefined,
    options: FindOptions<Loose> | undefined,
  ): Loose[] {
    const shape = whereShape(method, where);
    const orderBy = options?.orderBy;
    let orderKey = "";
    for (const name in orderBy) {
      columnOf(method, name);
      const direction = orderBy[name];
      if (direction !== "asc" && direction !== "desc") {
        throw new Error(
          `${label(method)}: orderBy.${name} is ${JSON.stringify(direction)}; use "asc" or "desc"`,
        );
      }
      orderKey += name + (direction === "asc" ? ASC_FORM : DESC_FORM);
    }
    const params = shape.params;
    let page = "";
    if (options?.limit !== undefined) {
      page = " LIMIT ?";
      params.push(pageNumber(method, "limit", options.limit));
    }
    if (options?.offset !== undefined) {
      // SQLite takes OFFSET only after a LIMIT; -1 is its "no limit", never a caller's value.
      page = page === "" ? " LIMIT -1 OFFSET ?" : " LIMIT ? OFFSET ?";
      params.push(pageNumber(method, "offset", options.offset));
    }
    const prepared = statement(`select\u0000${shape.key}\u0000${orderKey}\u0000${page}`, () => {
      const order = Object.entries(orderBy ?? {})
        .map(([name, direction]) => `${quoteIdentifier(name)} ${String(direction).toUpperCase()}`)
        .join(", ");
      return (
        `SELECT * FROM ${tableId}${whereSQL(shape)}` +
        `${order === "" ? "" : ` ORDER BY ${order}`}${page}`
      );
    });
    const rows = prepared.all(...(params as string[])) as Loose[];
    for (const row of rows) readRow(row);
    return rows;
  }

  function updateRows(method: string, where: Loose | undefined, patch: Loose): Loose[] {
    const { key, names, params } = collectWrites(method, patch, "");
    const touched = onUpdateNow.filter((name) => !names.includes(name));
    if (names.length === 0 && touched.length === 0) {
      throw new Error(`${label(method)}: the patch is empty, so there is nothing to update`);
    }
    const shape = whereShape(method, where);
    const prepared = statement(
      `update\u0000${key}\u0001${touched.join("\u0000")}\u0001${shape.key}`,
      () => {
        const sets = [
          ...names.map((name) => `${quoteIdentifier(name)} = ?`),
          ...touched.map((name) => `${quoteIdentifier(name)} = ${NOW_SQL}`),
        ];
        return `UPDATE ${tableId} SET ${sets.join(", ")}${whereSQL(shape)} RETURNING *`;
      },
    );
    let rows: Loose[];
    try {
      rows = prepared.all(...([...params, ...shape.params] as string[])) as Loose[];
    } catch (error) {
      throw translated(method, error, names, params);
    }
    for (const row of rows) readRow(row);
    return rows;
  }

  function deleteRows(method: string, where: Loose | undefined): number {
    const shape = whereShape(method, where);
    const prepared = statement(`delete\u0000${shape.key}`, () => {
      return `DELETE FROM ${tableId}${whereSQL(shape)}`;
    });
    try {
      return prepared.run(...(shape.params as string[])).changes;
    } catch (error) {
      throw translated(method, error);
    }
  }

  function requireWhere(method: string, where: Loose | undefined, instead: string): Loose {
    if (where !== undefined && where !== null && Object.keys(where).length > 0) return where;
    throw new Error(
      `${label(method)}: an empty where would touch every row of "${def.name}"; ` +
        `call ${instead} if that is what you mean`,
    );
  }

  const api: TableApi<Loose> = {
    insert(row) {
      return insertOne("insert", row as Loose);
    },
    insertMany(rows) {
      if (rows.length === 0) return [];
      return database.transaction(() => rows.map((row) => insertOne("insertMany", row as Loose)))();
    },
    find(where, options) {
      return selectRows("find", where as Loose | null | undefined, options as FindOptions<Loose>);
    },
    findOne(where, options) {
      const rows = selectRows("findOne", where as Loose, { orderBy: options?.orderBy, limit: 1 });
      return rows[0] ?? null;
    },
    update(where, patch) {
      return updateRows("update", requireWhere("update", where, "updateAll()"), patch as Loose);
    },
    updateAll(patch) {
      return updateRows("updateAll", undefined, patch as Loose);
    },
    delete(where) {
      return deleteRows("delete", requireWhere("delete", where, "deleteAll()"));
    },
    deleteAll() {
      return deleteRows("deleteAll", undefined);
    },
    count(where) {
      const shape = whereShape("count", where as Loose | null | undefined);
      const prepared = statement(`count\u0000${shape.key}`, () => {
        return `SELECT count(*) AS n FROM ${tableId}${whereSQL(shape)}`;
      });
      const row = prepared.get(...(shape.params as string[])) as { n: number };
      return row.n;
    },
  };
  return api as unknown as TableApi;
}

// ---------------------------------------------------------------------------
// db.sql
// ---------------------------------------------------------------------------

function sqlParam(value: unknown): unknown {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new Error("db.sql``: a Date value is invalid");
    return value.toISOString();
  }
  if (typeof value === "boolean") return value ? 1 : 0;
  if (value === undefined) throw new Error("db.sql``: a value is undefined; pass null for NULL");
  if (typeof value === "object" && value !== null && !(value instanceof Uint8Array)) {
    throw new Error(
      "db.sql``: an object or array cannot be bound; pass JSON.stringify(value) to bind it as text",
    );
  }
  if (typeof value === "function" || typeof value === "symbol") {
    throw new Error(`db.sql\`\`: a ${typeof value} cannot be bound`);
  }
  return value;
}

export function createSqlRunner(database: Database): SqlRunner {
  // A tag's strings array is the same object on every call from one call site.
  const statements = new WeakMap<TemplateStringsArray, Statement>();
  function run<TRow>(strings: TemplateStringsArray, ...values: SqlParam[]): TRow[] {
    let prepared = statements.get(strings);
    if (prepared === undefined) {
      prepared = database.prepare(strings.join("?"));
      statements.set(strings, prepared);
    }
    return prepared.all(...(values.map(sqlParam) as string[])) as TRow[];
  }
  return run;
}

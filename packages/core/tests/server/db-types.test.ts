import { describe, expect, it } from "bun:test";

import {
  column,
  type ColumnBuilder,
  type ColumnDef,
  createDb,
  type DbInstance,
  sql,
  table,
  type TableDef,
} from "../../src/server";

// ---------------------------------------------------------------------------
// PRD-162 task 1: column builders carry the types the table API needs.
// These functions are never run; tsc --noEmit (bun run check) is the test.
// ---------------------------------------------------------------------------

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
function assertType<T extends true>(_value?: T): void {}

function existingSchemaUnchanged(): DbInstance {
  // The shapes apps and packages wrote before PRD-162.
  const todos: TableDef = table("todos", {
    id: column.integer().primaryKey().autoIncrement(),
    title: column.text().notNull(),
    done: column.integer().default(0),
    score: column.real().default("1"),
    data: column.blob(),
    note: column.text().default(null),
    raw: { type: "integer", notNull: true },
  });
  const fields: Record<string, ColumnBuilder> = {
    nickname: column.text(),
    age: column.integer().notNull(),
  };
  const defs: Record<string, ColumnDef> = {};
  for (const [name, builder] of Object.entries(fields)) defs[name] = builder.def;
  const dynamic: Record<string, ColumnBuilder | ColumnDef> = { id: column.integer() };
  const other: TableDef = table("other", dynamic);
  const name: string = todos.name;
  const columns: Record<string, ColumnDef> = todos.columns;
  void name;
  void columns;
  return createDb({ url: ":memory:", schema: { todos, other } });
}

function builderTypes(): void {
  const text = column.text();
  assertType<Equal<typeof text, ColumnBuilder<string, false, false, "text">>>();
  assertType<
    Equal<ReturnType<typeof column.integer>, ColumnBuilder<number, false, false, "integer">>
  >();
  assertType<Equal<ReturnType<typeof column.real>, ColumnBuilder<number, false, false, "real">>>();
  assertType<
    Equal<ReturnType<typeof column.blob>, ColumnBuilder<Uint8Array, false, false, "blob">>
  >();

  const id = column.uuid().primaryKey();
  assertType<Equal<typeof id, ColumnBuilder<string, true, true, "uuid">>>();
  const serial = column.integer().primaryKey().autoIncrement();
  assertType<Equal<typeof serial, ColumnBuilder<number, true, true, "integer">>>();
  const required = column.text().notNull();
  assertType<Equal<typeof required, ColumnBuilder<string, true, false, "text">>>();
  const flag = column.boolean().notNull().default(false);
  assertType<Equal<typeof flag, ColumnBuilder<boolean, true, true, "boolean">>>();
  const at = column.timestamp().notNull().defaultNow().onUpdateNow();
  assertType<Equal<typeof at, ColumnBuilder<string, true, true, "timestamp">>>();
  const meta = column.json<{ tags: string[] }>();
  assertType<Equal<typeof meta, ColumnBuilder<{ tags: string[] }, false, false, "json">>>();
  const role = column.enum(["reader", "admin"]).notNull();
  assertType<Equal<typeof role, ColumnBuilder<"reader" | "admin", true, false, "enum">>>();
  const checked = column
    .text()
    .check(sql`length(x) > 0`)
    .unique();
  assertType<Equal<typeof checked, ColumnBuilder<string, false, false, "text">>>();
  const expression = column.text().default(sql`CURRENT_TIMESTAMP`);
  assertType<Equal<typeof expression, ColumnBuilder<string, false, true, "text">>>();

  const users = table("users", { id: column.uuid().primaryKey(), name: column.text() });
  const authorId = column.uuid().notNull().references(users.id, { onDelete: "cascade" });
  // A reference must be given on insert, so its uuid has no generated default.
  assertType<Equal<typeof authorId, ColumnBuilder<string, true, false, "uuid">>>();
  assertType<Equal<typeof users.id, ColumnBuilder<string, true, true, "uuid">>>();
  // The table's own name wins over a column called name.
  assertType<Equal<typeof users.name, string>>();
}

function rejected(): void {
  // @ts-expect-error - defaultNow() is for timestamp columns
  column.text().defaultNow();
  // @ts-expect-error - onUpdateNow() is for timestamp columns
  column.integer().onUpdateNow();
  // @ts-expect-error - an enum default must be one of its values
  column.enum(["a", "b"]).default("c");
  // @ts-expect-error - a boolean default is a boolean
  column.boolean().default(1);
  // @ts-expect-error - a json default has the column's shape
  column.json<{ tags: string[] }>().default({ tags: [1] });
  // @ts-expect-error - onDelete takes a foreign key action
  column.uuid().references(column.uuid(), { onDelete: "drop" });
}

describe("column(): types", () => {
  it("compile-time only; tsc checks this file", () => {
    expect(typeof existingSchemaUnchanged).toBe("function");
    expect(typeof builderTypes).toBe("function");
    expect(typeof rejected).toBe("function");
  });
});

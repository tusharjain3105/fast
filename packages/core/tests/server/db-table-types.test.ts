import { describe, expect, it } from "bun:test";

import {
  column,
  createDb,
  type DbInstance,
  type InsertOf,
  type RowOf,
  table,
  type TableDef,
  type UpdateOf,
} from "../../src/server";

// ---------------------------------------------------------------------------
// PRD-162 task 2: rows, inserts and updates inferred from the schema.
// These functions are never run; tsc --noEmit (bun run check) is the test.
// ---------------------------------------------------------------------------

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
function assertType<T extends true>(_value?: T): void {}

const users = table("users", {
  id: column.uuid().primaryKey(),
  email: column.text().notNull().unique(),
  role: column.enum(["reader", "author", "admin"]).notNull().default("reader"),
  suspended: column.boolean().notNull().default(false),
  createdAt: column.timestamp().notNull().defaultNow(),
});

const posts = table("posts", {
  id: column.uuid().primaryKey(),
  authorId: column.uuid().notNull().references(users.id, { onDelete: "cascade" }),
  title: column.text().notNull(),
  meta: column.json<{ tags: string[] }>(),
  status: column.enum(["draft", "published"]).notNull().default("draft"),
  publishedAt: column.timestamp(),
  updatedAt: column.timestamp().notNull().defaultNow().onUpdateNow(),
});

const postTags = table("post_tags", {
  id: column.integer().primaryKey().autoIncrement(),
  tag: column.text().notNull(),
});

const db = createDb({ url: ":memory:", schema: { users, posts, postTags } });

function inferredRows(): void {
  type Post = RowOf<typeof db.posts>;
  assertType<
    Equal<
      Post,
      {
        id: string;
        authorId: string;
        title: string;
        meta: { tags: string[] } | null;
        status: "draft" | "published";
        publishedAt: string | null;
        updatedAt: string;
      }
    >
  >();
  // RowOf takes the table() too.
  assertType<Equal<RowOf<typeof posts>, Post>>();
  assertType<Equal<RowOf<typeof db.postTags>, { id: number; tag: string }>>();
  assertType<Equal<RowOf<typeof db.users>["suspended"], boolean>>();

  const found: Post[] = db.posts.find({ status: "draft" }, { orderBy: { updatedAt: "desc" } });
  const one: Post | null = db.posts.findOne({ id: "x" });
  const inserted: Post = db.posts.insert({ authorId: "u", title: "Hello" });
  const changed: Post[] = db.posts.update({ id: inserted.id }, { publishedAt: new Date() });
  const removed: number = db.posts.delete({ id: ["a", "b"] });
  const counted: number = db.users.count({ suspended: false });
  const rows: { n: number }[] = db.sql<{ n: number }>`select count(*) as n from posts`;
  void [found, one, changed, removed, counted, rows];
}

function inferredInserts(): void {
  type PostInsert = InsertOf<typeof db.posts>;
  // Required: notNull without a default. Optional: a default, a uuid key or nullable.
  const minimal: PostInsert = { authorId: "u", title: "t" };
  const full: PostInsert = {
    id: "p",
    authorId: "u",
    title: "t",
    meta: { tags: ["a"] },
    status: "published",
    publishedAt: new Date(),
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
  const nulls: PostInsert = { authorId: "u", title: "t", meta: null, publishedAt: null };
  const tag: InsertOf<typeof db.postTags> = { tag: "x" };
  const patch: UpdateOf<typeof db.posts> = { status: "published" };
  const empty: UpdateOf<typeof db.posts> = {};
  void [minimal, full, nulls, tag, patch, empty];
}

function rejected(): void {
  // @ts-expect-error - a required field (title) is missing
  db.posts.insert({ authorId: "u" });
  // @ts-expect-error - no such column
  db.posts.insert({ authorId: "u", title: "t", titel: "typo" });
  // @ts-expect-error - not one of the enum's values
  db.posts.insert({ authorId: "u", title: "t", status: "archived" });
  // @ts-expect-error - the JSON has the wrong shape
  db.posts.insert({ authorId: "u", title: "t", meta: { tags: [1] } });
  // @ts-expect-error - a notNull column cannot be set to null
  db.posts.update({ id: "p" }, { title: null });
  // @ts-expect-error - no such column in a where
  db.posts.find({ autorId: "u" });
  // @ts-expect-error - a boolean is compared with a boolean
  db.users.count({ suspended: 0 });
  // @ts-expect-error - orderBy takes asc or desc
  db.posts.find({}, { orderBy: { title: "up" } });
  // @ts-expect-error - orderBy names a column
  db.posts.find({}, { orderBy: { nope: "asc" } });
  // @ts-expect-error - no such table
  void db.comments;
  // @ts-expect-error - a missing required field in insertMany
  db.posts.insertMany([{ authorId: "u", title: "t" }, { authorId: "u" }]);
}

function existingSchema(): void {
  // The four storage types and five modifiers of before PRD-162.
  const todos = table("todos", {
    id: column.integer().primaryKey().autoIncrement(),
    title: column.text().notNull(),
    done: column.integer().notNull().default(0),
    score: column.real(),
    data: column.blob(),
    note: column.text().default("none"),
  });
  const old = createDb({ url: ":memory:", schema: { todos } });
  assertType<
    Equal<
      RowOf<typeof old.todos>,
      {
        id: number;
        title: string;
        done: number;
        score: number | null;
        data: Uint8Array | null;
        note: string | null;
      }
    >
  >();
  const todo: InsertOf<typeof old.todos> = { title: "t" };
  void todo;
  // A raw ColumnDef reads by its storage type.
  const raw = table("raw", {
    id: { type: "integer", primaryKey: true },
    label: { type: "text" },
    size: { type: "real", notNull: true },
  });
  assertType<Equal<RowOf<typeof raw>, { id: number; label: string | null; size: number }>>();
  const rawInsert: InsertOf<typeof raw> = { size: 1 };
  void rawInsert;
  // A db still assigns to DbInstance, and a schema of plain TableDefs still compiles.
  const asInstance: DbInstance = old;
  const loose: TableDef = todos;
  const wide = createDb({ url: ":memory:", schema: { loose } });
  const looseRows: Record<string, unknown>[] = wide.loose.find();
  const bare: DbInstance = createDb({ url: ":memory:" });
  void [asInstance, looseRows, bare];
}

describe("db.<table>: types", () => {
  it("compile-time only; tsc checks this file", () => {
    expect(typeof inferredRows).toBe("function");
    expect(typeof inferredInserts).toBe("function");
    expect(typeof rejected).toBe("function");
    expect(typeof existingSchema).toBe("function");
  });
});

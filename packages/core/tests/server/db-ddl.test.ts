import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";

import { column, type ColumnDef, createDb, sql, table } from "../../src/db";
import * as server from "../../src/server";
import { columnSQL, createTableSQL, NOW_SQL, UUID_SQL } from "../../src/server/db-ddl";

// ---------------------------------------------------------------------------
// PRD-162 task 1: the SQL each column type and modifier produces
// ---------------------------------------------------------------------------

describe("column(): the four storage types are unchanged", () => {
  it("integer, text, real and blob with every modifier: the SQL of before", () => {
    const legacy = table("legacy", {
      id: column.integer().primaryKey().autoIncrement(),
      name: column.text().notNull().unique(),
      score: column.real().default(1.5),
      data: column.blob(),
      kind: column.text().notNull().default("it's"),
      note: column.text().default(null),
      code: column.text().primaryKey().notNull().unique(),
    });
    expect(createTableSQL(legacy)).toBe(
      'CREATE TABLE "legacy" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "name" TEXT NOT NULL UNIQUE, ' +
        '"score" REAL DEFAULT 1.5, "data" BLOB, "kind" TEXT NOT NULL DEFAULT \'it\'\'s\', ' +
        '"note" TEXT DEFAULT NULL, "code" TEXT PRIMARY KEY)',
    );
  });

  it("a raw ColumnDef still works as a column", () => {
    const raw = table("raw", { id: { type: "integer", primaryKey: true } });
    expect(createTableSQL(raw)).toBe('CREATE TABLE "raw" ("id" INTEGER PRIMARY KEY)');
  });

  it("a non-finite number default is refused", () => {
    expect(() => columnSQL("n", column.real().default(Number.NaN).def)).toThrow(/finite/);
  });
});

describe("column.uuid()", () => {
  it("text with a v4 uuid default made by SQLite", () => {
    expect(columnSQL("id", column.uuid().def)).toBe(`"id" TEXT DEFAULT (${UUID_SQL})`);
  });

  it("as a primary key: NOT NULL, since a TEXT primary key in SQLite otherwise takes NULL", () => {
    expect(columnSQL("id", column.uuid().primaryKey().def)).toBe(
      `"id" TEXT PRIMARY KEY NOT NULL DEFAULT (${UUID_SQL})`,
    );
  });

  it("the default produces distinct v4 uuids", () => {
    const db = new Database(":memory:");
    const rows = db.query(`SELECT ${UUID_SQL} AS id FROM (SELECT 1 UNION ALL SELECT 2)`).all() as {
      id: string;
    }[];
    for (const { id } of rows) {
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
    expect(rows[0]?.id).not.toBe(rows[1]?.id);
    db.close();
  });

  it("an explicit default replaces the generated one", () => {
    expect(columnSQL("id", column.uuid().default("x").def)).toBe(`"id" TEXT DEFAULT 'x'`);
  });

  it("a uuid that references another table gets no generated default", () => {
    const users = table("users", { id: column.uuid().primaryKey() });
    expect(columnSQL("authorId", column.uuid().notNull().references(users.id).def)).toBe(
      `"authorId" TEXT NOT NULL`,
    );
  });
});

describe("column.boolean()", () => {
  it("integer with a CHECK on 0 and 1", () => {
    expect(columnSQL("done", column.boolean().def)).toBe(`"done" INTEGER CHECK ("done" IN (0, 1))`);
  });

  it("default(true) and default(false): 1 and 0", () => {
    expect(columnSQL("a", column.boolean().notNull().default(false).def)).toBe(
      `"a" INTEGER NOT NULL DEFAULT 0 CHECK ("a" IN (0, 1))`,
    );
    expect(columnSQL("b", column.boolean().default(true).def)).toBe(
      `"b" INTEGER DEFAULT 1 CHECK ("b" IN (0, 1))`,
    );
  });
});

describe("column.timestamp()", () => {
  it("ISO 8601 text", () => {
    expect(columnSQL("at", column.timestamp().def)).toBe(`"at" TEXT`);
  });

  it("defaultNow(): an ISO 8601 UTC default made by SQLite", () => {
    expect(columnSQL("at", column.timestamp().notNull().defaultNow().def)).toBe(
      `"at" TEXT NOT NULL DEFAULT (${NOW_SQL})`,
    );
    const db = new Database(":memory:");
    const row = db.query(`SELECT ${NOW_SQL} AS now`).get() as { now: string };
    expect(row.now).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(Math.abs(Date.parse(row.now) - Date.now())).toBeLessThan(60_000);
    db.close();
  });

  it("onUpdateNow(): recorded for the table API, no SQL", () => {
    const def = column.timestamp().notNull().defaultNow().onUpdateNow().def;
    expect(def.onUpdateNow).toBe(true);
    expect(columnSQL("at", def)).toBe(`"at" TEXT NOT NULL DEFAULT (${NOW_SQL})`);
  });

  it("a Date default is stored as its ISO string", () => {
    expect(columnSQL("at", column.timestamp().default(new Date(0)).def)).toBe(
      `"at" TEXT DEFAULT '1970-01-01T00:00:00.000Z'`,
    );
  });
});

describe("column.json()", () => {
  it("text with a CHECK that it is valid JSON", () => {
    expect(columnSQL("meta", column.json<{ tags: string[] }>().def)).toBe(
      `"meta" TEXT CHECK (json_valid("meta"))`,
    );
  });

  it("a default is stored as JSON text", () => {
    expect(columnSQL("meta", column.json<{ tags: string[] }>().default({ tags: ["a"] }).def)).toBe(
      `"meta" TEXT DEFAULT '{"tags":["a"]}' CHECK (json_valid("meta"))`,
    );
  });
});

describe("column.enum()", () => {
  it("text with a CHECK on the values", () => {
    expect(
      columnSQL(
        "role",
        column
          .enum(["reader", "it's"] as const)
          .notNull()
          .default("reader").def,
      ),
    ).toBe(`"role" TEXT NOT NULL DEFAULT 'reader' CHECK ("role" IN ('reader', 'it''s'))`);
  });

  it("records the values on the column", () => {
    expect(column.enum(["a", "b"]).def.values).toEqual(["a", "b"]);
  });

  it("refuses no values, and a default that is not one of them", () => {
    expect(() => column.enum([])).toThrow(/at least one/);
    expect(() => column.enum(["a"]).default("b" as "a")).toThrow(/"b" is not one of/);
  });
});

describe("sql``: expression defaults and checks", () => {
  it("default(sql``): an expression default in parentheses", () => {
    expect(columnSQL("at", column.text().default(sql`CURRENT_TIMESTAMP`).def)).toBe(
      `"at" TEXT DEFAULT (CURRENT_TIMESTAMP)`,
    );
  });

  it("a plain string default is still a quoted literal", () => {
    expect(columnSQL("at", column.text().default("CURRENT_TIMESTAMP").def)).toBe(
      `"at" TEXT DEFAULT 'CURRENT_TIMESTAMP'`,
    );
  });

  it("check(sql``): a column CHECK; several are kept in order", () => {
    const def = column
      .text()
      .notNull()
      .check(sql`length("title") > 0`)
      .check(sql`length("title") <= ${280}`).def;
    expect(columnSQL("title", def)).toBe(
      `"title" TEXT NOT NULL CHECK (length("title") > 0) CHECK (length("title") <= 280)`,
    );
  });

  it("interpolated strings become quoted literals and fragments splice in", () => {
    expect(sql`a = ${"it's"} AND ${sql`b IS NULL`}`.text).toBe(`a = 'it''s' AND b IS NULL`);
  });

  it("values: null, booleans, bigint, Date, numbers and strings", () => {
    const at = new Date(0);
    expect(sql`${null}, ${true}, ${false}, ${12n}, ${at}, ${-1.5}, ${"a'b"}`.text).toBe(
      `NULL, 1, 0, 12, '1970-01-01T00:00:00.000Z', -1.5, 'a''b'`,
    );
  });

  it("values: refuses NaN, Infinity, undefined, functions, symbols, objects and arrays", () => {
    expect(() => sql`${Number.NaN}`).toThrow(/finite/);
    expect(() => sql`${Number.POSITIVE_INFINITY}`).toThrow(/finite/);
    expect(() => sql`${undefined}`).toThrow(/undefined/);
    expect(() => sql`${() => 1}`).toThrow(/function/);
    expect(() => sql`${Symbol("x")}`).toThrow(/symbol/);
    expect(() => sql`${{ a: 1 }}`).toThrow(/JSON.stringify/);
    expect(() => sql`${[1, 2]}`).toThrow(/JSON.stringify/);
  });

  it("check() refuses a plain string", () => {
    // @ts-expect-error - check() takes an sql`` fragment
    expect(() => column.text().check("x > 0")).toThrow(/sql`/);
  });

  it("sql is exported from @fast/core/server", () => {
    expect(server.sql).toBe(sql);
  });
});

describe("references(): foreign keys", () => {
  const users = table("users", {
    id: column.uuid().primaryKey(),
    email: column.text().notNull().unique(),
    nickname: column.text(),
  });

  it("table() exposes its columns as references", () => {
    expect(users.id.def).toBe(users.columns.id as ColumnDef);
    expect(Object.keys(users)).toEqual(["name", "columns"]);
  });

  it("emits a table FOREIGN KEY with ON DELETE and ON UPDATE", () => {
    const posts = table("posts", {
      id: column.integer().primaryKey(),
      authorId: column.uuid().notNull().references(users.id, { onDelete: "cascade" }),
      editor: column.text().references(users.email, { onDelete: "set null", onUpdate: "restrict" }),
    });
    expect(createTableSQL(posts)).toBe(
      'CREATE TABLE "posts" ("id" INTEGER PRIMARY KEY, "authorId" TEXT NOT NULL, "editor" TEXT, ' +
        'FOREIGN KEY ("authorId") REFERENCES "users" ("id") ON DELETE CASCADE, ' +
        'FOREIGN KEY ("editor") REFERENCES "users" ("email") ON DELETE SET NULL ON UPDATE RESTRICT)',
    );
  });

  it("records the target on the column def", () => {
    const def = column.uuid().references(users.id, { onUpdate: "cascade" }).def;
    expect(def.references).toEqual({ table: "users", column: "id", onUpdate: "cascade" });
  });

  it("refuses a column that belongs to no table, and one that is not a key", () => {
    expect(() => column.uuid().references(column.uuid())).toThrow(/table\(\)/);
    expect(() => column.text().references(users.nickname)).toThrow(
      /"users"."nickname" is neither a primary key nor unique/,
    );
  });

  it("a column named name or columns does not replace the table's own fields", () => {
    const tags = table("tags", { id: column.integer().primaryKey(), name: column.text() });
    expect(tags.name).toBe("tags");
    expect(Object.keys(tags.columns)).toEqual(["id", "name"]);
  });
});

describe("createTableSQL(): The shape example", () => {
  it("users and posts", () => {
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
    expect(createTableSQL(users)).toBe(
      `CREATE TABLE "users" ("id" TEXT PRIMARY KEY NOT NULL DEFAULT (${UUID_SQL}), ` +
        `"email" TEXT NOT NULL UNIQUE, ` +
        `"role" TEXT NOT NULL DEFAULT 'reader' CHECK ("role" IN ('reader', 'author', 'admin')), ` +
        `"suspended" INTEGER NOT NULL DEFAULT 0 CHECK ("suspended" IN (0, 1)), ` +
        `"createdAt" TEXT NOT NULL DEFAULT (${NOW_SQL}))`,
    );
    expect(createTableSQL(posts)).toBe(
      `CREATE TABLE "posts" ("id" TEXT PRIMARY KEY NOT NULL DEFAULT (${UUID_SQL}), ` +
        `"authorId" TEXT NOT NULL, "title" TEXT NOT NULL, ` +
        `"meta" TEXT CHECK (json_valid("meta")), ` +
        `"status" TEXT NOT NULL DEFAULT 'draft' CHECK ("status" IN ('draft', 'published')), ` +
        `"publishedAt" TEXT, "updatedAt" TEXT NOT NULL DEFAULT (${NOW_SQL}), ` +
        `FOREIGN KEY ("authorId") REFERENCES "users" ("id") ON DELETE CASCADE)`,
    );
  });
});

describe("createDb(): foreign keys are enforced", () => {
  it("refuses an insert of a dangling reference on its connection", () => {
    const db = createDb({ url: ":memory:" });
    db._db.exec('CREATE TABLE "users" ("id" TEXT PRIMARY KEY NOT NULL)');
    db._db.exec(
      'CREATE TABLE "posts" ("authorId" TEXT, FOREIGN KEY ("authorId") REFERENCES "users" ("id"))',
    );
    expect(() => db._db.run("INSERT INTO posts (authorId) VALUES ('nobody')")).toThrow(
      /FOREIGN KEY constraint failed/,
    );
    db._db.close();
  });

  it("turns PRAGMA foreign_keys on for its connection", () => {
    const db = createDb({ url: ":memory:" });
    expect(db._db.query("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
    db._db.close();
  });
});

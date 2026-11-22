import { afterEach, beforeEach, describe, expect, it } from "bun:test";

import { column, createDb, isDbError, sql, table } from "../../src/server";
import { createTableSQL } from "../../src/server/db-ddl";
import { STATEMENT_CACHE_LIMIT } from "../../src/server/db-table";
import {
  createTraceBuffer,
  disableTracing,
  enableTracing,
  runTraced,
  TRACE_HEADER,
} from "../../src/server/trace";

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function makeSchema() {
  const users = table("users", {
    id: column.uuid().primaryKey(),
    email: column.text().notNull().unique(),
    role: column.enum(["reader", "author", "admin"]).notNull().default("reader"),
    suspended: column.boolean().notNull().default(false),
    age: column.integer().check(sql`age >= 0`),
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
    rank: column.real(),
    data: column.blob(),
  });
  return { users, posts, postTags };
}

function makeDb() {
  const schema = makeSchema();
  const db = createDb({ url: ":memory:", schema });
  for (const def of Object.values(schema)) db._db.exec(createTableSQL(def));
  return db;
}

type TestDb = ReturnType<typeof makeDb>;

function seedUser(db: TestDb, email = "ada@example.com"): string {
  return db.users.insert({ email }).id;
}

// ---------------------------------------------------------------------------
// Task 2: insert and insertMany
// ---------------------------------------------------------------------------

describe("db.<table>.insert()", () => {
  let db: TestDb;
  beforeEach(() => {
    db = makeDb();
  });
  afterEach(() => db._db.close());

  it("returns the inserted row with SQLite's defaults filled in", () => {
    const user = db.users.insert({ email: "ada@example.com" });
    expect(user.id).toMatch(UUID);
    expect(user.email).toBe("ada@example.com");
    expect(user.role).toBe("reader");
    expect(user.suspended).toBe(false);
    expect(user.age).toBeNull();
    expect(user.createdAt).toMatch(ISO);
  });

  it("the table is keyed by the schema key, not the SQL name", () => {
    const row = db.postTags.insert({ tag: "fast" });
    expect(row).toEqual({ id: 1, tag: "fast", rank: null, data: null });
    expect(db._db.query("select count(*) as n from post_tags").get()).toEqual({ n: 1 });
  });

  it("a row of nothing but defaults: inserted with DEFAULT VALUES", () => {
    const tags = table("tags", { id: column.integer().primaryKey(), name: column.text() });
    const small = createDb({ url: ":memory:", schema: { tags } });
    small._db.exec(createTableSQL(tags));
    expect(small.tags.insert({})).toEqual({ id: 1, name: null });
    small._db.close();
  });

  it("an undefined value is left out, so the default applies", () => {
    const user = db.users.insert({ email: "a@b.c", role: undefined });
    expect(user.role).toBe("reader");
  });

  it("an unknown column is refused, naming it", () => {
    expect(() => db.users.insert({ email: "a@b.c", nope: 1 } as never)).toThrow(
      /users.*"nope".*not a column/,
    );
  });

  it("insertMany: returns every row in order, in one transaction", () => {
    const authorId = seedUser(db);
    const rows = db.posts.insertMany([
      { authorId, title: "one" },
      { authorId, title: "two", status: "published" },
    ]);
    expect(rows.map((row) => [row.title, row.status])).toEqual([
      ["one", "draft"],
      ["two", "published"],
    ]);
    expect(() =>
      db.posts.insertMany([
        { authorId, title: "three" },
        { authorId: "missing", title: "four" },
      ]),
    ).toThrow();
    expect(db.posts.count()).toBe(2);
  });

  it("insertMany of nothing: returns an empty array", () => {
    expect(db.posts.insertMany([])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Task 2: find, findOne and count with every where form
// ---------------------------------------------------------------------------

describe("db.<table>.find(): where, orderBy, limit and offset", () => {
  let db: TestDb;
  let authorId: string;
  let otherId: string;
  beforeEach(() => {
    db = makeDb();
    authorId = seedUser(db);
    otherId = seedUser(db, "grace@example.com");
    db.posts.insertMany([
      { authorId, title: "b", status: "published", meta: { tags: ["x"] } },
      { authorId, title: "a" },
      { authorId: otherId, title: "c", publishedAt: "2026-01-02T00:00:00.000Z" },
      { authorId: otherId, title: "d", status: "published" },
    ]);
  });
  afterEach(() => db._db.close());

  function titles(rows: readonly { title: string }[]): string[] {
    return rows.map((row) => row.title);
  }

  it("no where: every row", () => {
    expect(titles(db.posts.find({}, { orderBy: { title: "asc" } }))).toEqual(["a", "b", "c", "d"]);
    expect(db.posts.find()).toHaveLength(4);
  });

  it("several keys: AND of equalities", () => {
    expect(titles(db.posts.find({ authorId, status: "published" }))).toEqual(["b"]);
  });

  it("an array: IN", () => {
    const rows = db.posts.find({ title: ["a", "d", "zz"] }, { orderBy: { title: "asc" } });
    expect(titles(rows)).toEqual(["a", "d"]);
    expect(db.posts.find({ title: [] })).toEqual([]);
  });

  it("null: IS NULL", () => {
    expect(titles(db.posts.find({ publishedAt: null }, { orderBy: { title: "asc" } }))).toEqual([
      "a",
      "b",
      "d",
    ]);
  });

  it("an undefined value is refused, so a missing variable cannot widen the match", () => {
    expect(() => db.posts.find({ authorId: undefined })).toThrow(/authorId.*undefined/);
  });

  it("orderBy: several keys in order, asc and desc", () => {
    const rows = db.posts.find({}, { orderBy: { status: "desc", title: "desc" } });
    expect(titles(rows)).toEqual(["d", "b", "c", "a"]);
  });

  it("limit and offset", () => {
    const page = db.posts.find({}, { orderBy: { title: "asc" }, limit: 2, offset: 1 });
    expect(titles(page)).toEqual(["b", "c"]);
    expect(titles(db.posts.find({}, { orderBy: { title: "asc" }, offset: 3 }))).toEqual(["d"]);
  });

  it("an orderBy direction other than asc or desc is refused", () => {
    expect(() => db.posts.find({}, { orderBy: { title: "sideways" as "asc" } })).toThrow(
      /asc.*desc/,
    );
  });

  it("findOne: the row, or null", () => {
    expect(db.posts.findOne({ title: "c" })?.authorId).toBe(otherId);
    expect(db.posts.findOne({ title: "nope" })).toBeNull();
  });

  it("count: with and without where", () => {
    expect(db.posts.count()).toBe(4);
    expect(db.posts.count({ status: "published" })).toBe(2);
    expect(db.users.count({ suspended: false })).toBe(2);
  });

  it("a where on a boolean or timestamp maps the value the way a write does", () => {
    db.users.update({ email: "grace@example.com" }, { suspended: true });
    expect(db.users.findOne({ suspended: true })?.email).toBe("grace@example.com");
    expect(db.posts.findOne({ publishedAt: new Date("2026-01-02T00:00:00Z") })?.title).toBe("c");
  });
});

// ---------------------------------------------------------------------------
// Task 2: update, delete and the empty-where guard
// ---------------------------------------------------------------------------

describe("db.<table>.update() and delete()", () => {
  let db: TestDb;
  let authorId: string;
  beforeEach(() => {
    db = makeDb();
    authorId = seedUser(db);
    db.posts.insertMany([
      { authorId, title: "a" },
      { authorId, title: "b" },
    ]);
  });
  afterEach(() => db._db.close());

  it("update: returns the changed rows, mapped", () => {
    const changed = db.posts.update({ title: "a" }, { status: "published", meta: { tags: ["t"] } });
    expect(changed).toHaveLength(1);
    expect(changed[0]?.status).toBe("published");
    expect(changed[0]?.meta).toEqual({ tags: ["t"] });
    expect(db.posts.update({ title: "zz" }, { status: "published" })).toEqual([]);
  });

  it("update: sets onUpdateNow columns to the current time", () => {
    db._db.run("update posts set updatedAt = '2000-01-01T00:00:00.000Z'");
    const [row] = db.posts.update({ title: "a" }, { title: "a2" });
    expect(row?.updatedAt).toMatch(ISO);
    expect(row?.updatedAt).not.toBe("2000-01-01T00:00:00.000Z");
    expect(db.posts.findOne({ title: "b" })?.updatedAt).toBe("2000-01-01T00:00:00.000Z");
  });

  it("update: an explicit value for an onUpdateNow column wins", () => {
    const [row] = db.posts.update({ title: "a" }, { updatedAt: "2001-02-03T04:05:06.000Z" });
    expect(row?.updatedAt).toBe("2001-02-03T04:05:06.000Z");
  });

  it("update: an empty patch touches onUpdateNow columns, and is refused without any", () => {
    db._db.run("update posts set updatedAt = '2000-01-01T00:00:00.000Z'");
    expect(db.posts.update({ title: "a" }, {})[0]?.updatedAt).not.toBe("2000-01-01T00:00:00.000Z");
    expect(() => db.users.update({ id: authorId }, {})).toThrow(/patch is empty/);
  });

  it("delete: returns the count", () => {
    expect(db.posts.delete({ title: ["a", "zz"] })).toBe(1);
    expect(db.posts.count()).toBe(1);
  });

  it("update and delete with an empty where are refused; updateAll and deleteAll opt in", () => {
    expect(() => db.posts.delete({})).toThrow(/deleteAll\(\)/);
    expect(() => db.posts.update({}, { title: "x" })).toThrow(/updateAll\(\)/);
    expect(db.posts.count()).toBe(2);
    expect(db.posts.updateAll({ status: "published" })).toHaveLength(2);
    expect(db.posts.deleteAll()).toBe(2);
    expect(db.posts.count()).toBe(0);
  });

  it("a foreign key with onDelete cascade removes the children", () => {
    expect(db.users.delete({ id: authorId })).toBe(1);
    expect(db.posts.count()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Task 2: value mapping both ways
// ---------------------------------------------------------------------------

describe("db.<table>: value mapping", () => {
  let db: TestDb;
  let authorId: string;
  beforeEach(() => {
    db = makeDb();
    authorId = seedUser(db);
  });
  afterEach(() => db._db.close());

  it("boolean: stored as 0/1, read as true/false", () => {
    db.users.insert({ email: "b@c.d", suspended: true });
    expect(db._db.query("select suspended from users order by email").all()).toEqual([
      { suspended: 0 },
      { suspended: 1 },
    ]);
    expect(db.users.findOne({ email: "b@c.d" })?.suspended).toBe(true);
  });

  it("json: stored as text, parsed on read; null stays SQL NULL", () => {
    const post = db.posts.insert({ authorId, title: "t", meta: { tags: ["a", "b"] } });
    expect(post.meta).toEqual({ tags: ["a", "b"] });
    expect(db._db.query("select meta from posts").get()).toEqual({ meta: '{"tags":["a","b"]}' });
    const bare = db.posts.insert({ authorId, title: "u", meta: null });
    expect(bare.meta).toBeNull();
    expect(db._db.query("select meta from posts where title = 'u'").get()).toEqual({ meta: null });
  });

  it("timestamp: a Date or ISO string on write, an ISO string on read", () => {
    const at = new Date("2026-03-04T05:06:07.089Z");
    const fromDate = db.posts.insert({ authorId, title: "d", publishedAt: at });
    expect(fromDate.publishedAt).toBe("2026-03-04T05:06:07.089Z");
    const fromString = db.posts.insert({
      authorId,
      title: "s",
      publishedAt: "2026-03-04T05:06:07Z",
    });
    expect(fromString.publishedAt).toBe("2026-03-04T05:06:07.000Z");
  });

  it("timestamp: a value that is not a time is refused, naming the column", () => {
    expect(() => db.posts.insert({ authorId, title: "x", publishedAt: "soon" })).toThrow(
      /posts.*publishedAt/,
    );
    expect(() =>
      db.posts.insert({ authorId, title: "x", publishedAt: new Date(Number.NaN) }),
    ).toThrow(/posts.*publishedAt/);
  });

  it("enum: a value outside the list is refused before SQLite, naming column and values", () => {
    let caught: unknown;
    try {
      db.posts.insert({ authorId, title: "x", status: "archived" as "draft" });
    } catch (error) {
      caught = error;
    }
    expect(isDbError(caught)).toBe(true);
    const failure = caught as { message: string; table: string; column: string };
    expect(failure.table).toBe("posts");
    expect(failure.column).toBe("status");
    expect(failure.message).toContain('"draft", "published"');
    expect(() => db.posts.update({ title: "x" }, { status: "gone" as "draft" })).toThrow(/status/);
  });

  it("blob and real round-trip", () => {
    const row = db.postTags.insert({ tag: "t", rank: 1.5, data: new Uint8Array([1, 2, 3]) });
    expect(row.rank).toBe(1.5);
    expect(Array.from(row.data ?? [])).toEqual([1, 2, 3]);
  });
});

// ---------------------------------------------------------------------------
// Task 2: constraint errors name the table and column
// ---------------------------------------------------------------------------

describe("db.<table>: constraint errors", () => {
  let db: TestDb;
  let authorId: string;
  beforeEach(() => {
    db = makeDb();
    authorId = seedUser(db);
  });
  afterEach(() => db._db.close());

  function failure(run: () => unknown): {
    message: string;
    table: string;
    column: string | null;
    constraint: string;
    cause: unknown;
  } {
    try {
      run();
    } catch (error) {
      expect(isDbError(error)).toBe(true);
      return error as never;
    }
    throw new Error("expected a DbError");
  }

  it("unique", () => {
    const error = failure(() => db.users.insert({ email: "ada@example.com" }));
    expect([error.table, error.column, error.constraint]).toEqual(["users", "email", "unique"]);
    expect(error.message).toContain('"users"."email"');
    expect((error.cause as { code: string }).code).toBe("SQLITE_CONSTRAINT_UNIQUE");
  });

  it("primary key", () => {
    const error = failure(() => db.users.insert({ id: authorId, email: "x@y.z" }));
    expect([error.table, error.column, error.constraint]).toEqual(["users", "id", "primary key"]);
  });

  it("not null", () => {
    const error = failure(() => db.users.insert({} as never));
    expect([error.table, error.column, error.constraint]).toEqual(["users", "email", "not null"]);
  });

  it("check", () => {
    const error = failure(() => db.users.insert({ email: "x@y.z", age: -1 }));
    expect([error.table, error.column, error.constraint]).toEqual(["users", "age", "check"]);
  });

  it("foreign key on insert and update: names the referencing column", () => {
    const insert = failure(() => db.posts.insert({ authorId: "nobody", title: "t" }));
    expect([insert.table, insert.column, insert.constraint]).toEqual([
      "posts",
      "authorId",
      "foreign key",
    ]);
    db.posts.insert({ authorId, title: "t" });
    const update = failure(() => db.posts.update({ title: "t" }, { authorId: "nobody" }));
    expect(update.column).toBe("authorId");
  });

  it("foreign key on delete: names the table and column that still reference the row", () => {
    const parents = table("parents", { id: column.integer().primaryKey() });
    const kids = table("kids", {
      id: column.integer().primaryKey(),
      parentId: column.integer().notNull().references(parents.id),
    });
    const small = createDb({ url: ":memory:", schema: { parents, kids } });
    small._db.exec(createTableSQL(parents));
    small._db.exec(createTableSQL(kids));
    small.parents.insert({ id: 1 });
    small.kids.insert({ parentId: 1 });
    let caught: unknown;
    try {
      small.parents.delete({ id: 1 });
    } catch (error) {
      caught = error;
    }
    expect(isDbError(caught)).toBe(true);
    expect((caught as Error).message).toContain('"kids"."parentId"');
    small._db.close();
  });
});

// ---------------------------------------------------------------------------
// Task 2: parameterisation and db.sql
// ---------------------------------------------------------------------------

describe("db.<table>: parameterised", () => {
  let db: TestDb;
  beforeEach(() => {
    db = makeDb();
  });
  afterEach(() => db._db.close());

  it("an injection attempt in a value is stored as text", () => {
    const attack = "x'); DROP TABLE users; --";
    const user = db.users.insert({ email: attack });
    expect(user.email).toBe(attack);
    expect(db.users.findOne({ email: attack })?.id).toBe(user.id);
    expect(db.users.count({ email: [attack, "' OR 1=1 --"] })).toBe(1);
    expect(db.users.count()).toBe(1);
  });

  it("statements are prepared once per table and shape", () => {
    const prepared: string[] = [];
    const original = db._db.prepare.bind(db._db);
    db._db.prepare = ((text: string) => {
      prepared.push(text);
      return original(text);
    }) as typeof db._db.prepare;
    db.users.insert({ email: "a@b.c" });
    db.users.insert({ email: "b@b.c" });
    db.users.find({ email: "a@b.c" });
    db.users.find({ email: "b@b.c" });
    db.users.find({ email: ["a", "b"] });
    db.users.find({ email: ["a", "b", "c"] });
    expect(prepared).toHaveLength(3);
    expect(prepared.join("\n")).not.toContain("a@b.c");
  });
});

describe("db.sql``", () => {
  let db: TestDb;
  beforeEach(() => {
    db = makeDb();
    db.users.insert({ email: "ada@example.com" });
  });
  afterEach(() => db._db.close());

  it("binds values as parameters and returns plain rows", () => {
    const rows = db.sql<{ email: string; suspended: number }>`
      select email, suspended from users where email like ${"%ada%"}`;
    expect(rows).toEqual([{ email: "ada@example.com", suspended: 0 }]);
  });

  it("a value is never SQL: an injection attempt matches nothing", () => {
    expect(db.sql`select * from users where email = ${"' OR 1=1 --"}`).toEqual([]);
    expect(db.sql`select count(*) as n from users`).toEqual([{ n: 1 }]);
  });

  it("runs writes, with RETURNING rows", () => {
    const rows = db.sql`update users set age = ${30} where email = ${"ada@example.com"} returning age`;
    expect(rows).toEqual([{ age: 30 }]);
  });

  it("a Date binds as its ISO string and a boolean as 0/1", () => {
    expect(db.sql`select ${new Date("2026-01-01T00:00:00Z")} as at, ${true} as yes`).toEqual([
      { at: "2026-01-01T00:00:00.000Z", yes: 1 },
    ]);
  });
});

// ---------------------------------------------------------------------------
// Task 2: reads and writes go through the instrumented _db
// ---------------------------------------------------------------------------

describe("db.<table>: tracked", () => {
  afterEach(() => disableTracing());

  it("table API calls show up as trace spans with their SQL", async () => {
    const db = makeDb();
    const buffer = createTraceBuffer();
    enableTracing(buffer);
    const res = await runTraced({ method: "GET", path: "/x" }, async () => {
      db.users.insert({ email: "a@b.c" });
      db.users.find({ email: "a@b.c" });
      db.sql`select 1 as one`;
      return new Response("ok");
    });
    const spans = buffer.get(res.headers.get(TRACE_HEADER) ?? "")?.spans ?? [];
    const statements = spans.map((span) => String(span.attrs.sql));
    expect(statements.some((text) => text.startsWith('INSERT INTO "users"'))).toBe(true);
    expect(statements.some((text) => text.startsWith('SELECT * FROM "users"'))).toBe(true);
    expect(statements.some((text) => text.includes("select 1 as one"))).toBe(true);
    db._db.close();
  });
});

describe("createDb(): schema keys", () => {
  it("a schema key that collides with the db's own members is refused", () => {
    const sqlTable = table("sql", { id: column.integer().primaryKey() });
    expect(() => createDb({ url: ":memory:", schema: { sql: sqlTable } })).toThrow(/"sql"/);
  });
});

// ---------------------------------------------------------------------------
// Task 2 review: paging input, the statement cache, composite unique, null where, JSON values
// ---------------------------------------------------------------------------

describe("db.<table>.find(): limit and offset are checked", () => {
  let db: TestDb;
  beforeEach(() => {
    db = makeDb();
    db.postTags.insertMany([{ tag: "a" }, { tag: "b" }, { tag: "c" }]);
  });
  afterEach(() => db._db.close());

  it("a non-negative safe integer is taken; 0 returns nothing", () => {
    expect(db.postTags.find({}, { limit: 0 })).toEqual([]);
    expect(db.postTags.find({}, { limit: 2, offset: 0 })).toHaveLength(2);
  });

  for (const [name, value] of [
    ["-1", -1],
    ["a float", 1.5],
    ["NaN", Number.NaN],
    ["a string", "2"],
    ["null", null],
    ["Infinity", Number.POSITIVE_INFINITY],
  ] as const) {
    it(`limit or offset of ${name}: refused, naming the option`, () => {
      expect(() => db.postTags.find({}, { limit: value as number })).toThrow(
        /limit must be a non-negative integer/,
      );
      expect(() => db.postTags.find({}, { offset: value as number })).toThrow(
        /offset must be a non-negative integer/,
      );
    });
  }
});

describe("db.<table>: the statement cache", () => {
  function spyPrepare(db: TestDb): { prepared: string[]; live: () => number } {
    const prepared: string[] = [];
    let finalized = 0;
    const original = db._db.prepare.bind(db._db);
    db._db.prepare = ((text: string) => {
      prepared.push(text);
      const statement = original(text);
      const finalize = statement.finalize.bind(statement);
      statement.finalize = () => {
        finalized++;
        finalize();
      };
      return statement;
    }) as typeof db._db.prepare;
    return { prepared, live: () => prepared.length - finalized };
  }

  it("permuted key orders share one statement for where, insert and update", () => {
    const db = makeDb();
    const { prepared } = spyPrepare(db);
    db.postTags.insert({ tag: "a", rank: 1 });
    db.postTags.insert({ rank: 2, tag: "b" });
    expect(db.postTags.find({ tag: "a", rank: 1 })).toHaveLength(1);
    expect(db.postTags.find({ rank: 2, tag: "b" })).toHaveLength(1);
    db.postTags.update({ tag: "a", rank: 1 }, { tag: "c", rank: 3 });
    expect(db.postTags.update({ rank: 3, tag: "c" }, { rank: 4, tag: "d" })[0]?.tag).toBe("d");
    expect(prepared).toHaveLength(3);
    db._db.close();
  });

  it("never holds more than its bound, finalizing what it evicts", () => {
    const wide = table("wide", {
      c0: column.integer(),
      c1: column.integer(),
      c2: column.integer(),
      c3: column.integer(),
      c4: column.integer(),
      c5: column.integer(),
      c6: column.integer(),
      c7: column.integer(),
      c8: column.integer(),
      c9: column.integer(),
    });
    const db = createDb({ url: ":memory:", schema: { wide } });
    db._db.exec(createTableSQL(wide));
    const { prepared, live } = spyPrepare(db as unknown as TestDb);
    const names = Object.keys(wide.columns);
    let peak = 0;
    for (let shape = 1; shape <= STATEMENT_CACHE_LIMIT + 50; shape++) {
      const orderBy: Record<string, "asc"> = {};
      names.forEach((name, bit) => {
        if ((shape >> bit) & 1) orderBy[name] = "asc";
      });
      db.wide.find({}, { orderBy });
      peak = Math.max(peak, live());
    }
    expect(prepared).toHaveLength(STATEMENT_CACHE_LIMIT + 50);
    expect(peak).toBe(STATEMENT_CACHE_LIMIT);
    db._db.close();
  });
});

describe("db.<table>: composite unique", () => {
  it("a unique index over several columns: column is null and the message names them all", () => {
    const pairs = table("pairs", { a: column.text(), b: column.text() });
    const db = createDb({ url: ":memory:", schema: { pairs } });
    db._db.exec('CREATE TABLE "pairs" ("a" TEXT, "b" TEXT, UNIQUE ("a", "b"))');
    db.pairs.insert({ a: "x", b: "y" });
    let caught: unknown;
    try {
      db.pairs.insert({ a: "x", b: "y" });
    } catch (error) {
      caught = error;
    }
    expect(isDbError(caught)).toBe(true);
    const failure = caught as { message: string; column: string | null; constraint: string };
    expect(failure.column).toBeNull();
    expect(failure.constraint).toBe("unique");
    expect(failure.message).toContain('"pairs"."a", "pairs"."b"');
    db._db.close();
  });
});

describe("db.<table>: null where and unstorable JSON", () => {
  let db: TestDb;
  beforeEach(() => {
    db = makeDb();
  });
  afterEach(() => db._db.close());

  it("find(null) and count(null): every row, like no where", () => {
    db.postTags.insert({ tag: "a" });
    expect(db.postTags.find(null)).toHaveLength(1);
    expect(db.postTags.count(null)).toBe(1);
  });

  it("a JSON value JSON.stringify drops (a function or symbol) is refused, naming the column", () => {
    const authorId = seedUser(db);
    expect(() =>
      db.posts.insert({ authorId, title: "t", meta: (() => 1) as unknown as { tags: string[] } }),
    ).toThrow(/"posts"\."meta".*JSON/);
    expect(() =>
      db.posts.insert({ authorId, title: "t", meta: Symbol("x") as unknown as { tags: string[] } }),
    ).toThrow(/"posts"\."meta".*JSON/);
    expect(db.posts.count()).toBe(0);
  });
});

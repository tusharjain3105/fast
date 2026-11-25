import { describe, expect, it } from "bun:test";

import { parseSchemaSource } from "../../src/studio/read-schema";

// ---------------------------------------------------------------------------
// PRD-162 task 3: every new column type and modifier, read from source
// ---------------------------------------------------------------------------

const SHAPE = `import { column, createDb, sql, table } from "@fast/core/server";

const ROLES = ["reader", "author", "admin"] as const;

const users = table("users", {
  id: column.uuid().primaryKey(),
  email: column.text().notNull().unique(),
  role: column.enum(ROLES).notNull().default("reader"),
  suspended: column.boolean().notNull().default(false),
  createdAt: column.timestamp().notNull().defaultNow(),
});

const posts = table("posts", {
  id: column.uuid().primaryKey(),
  authorId: column.uuid().notNull().references(users.id, { onDelete: "cascade", onUpdate: "restrict" }),
  title: column.text().notNull().check(sql\`length("title") > 0\`),
  meta: column.json<{ tags: string[] }>(),
  status: column.enum(["draft", "published"] as const).notNull().default("draft"),
  publishedAt: column.timestamp().default(sql\`CURRENT_TIMESTAMP\`),
  updatedAt: column.timestamp().notNull().defaultNow().onUpdateNow(),
});

export default createDb({ url: "app.db", schema: { members: users, posts } });
`;

function fieldsOf(table: string): Record<string, unknown>[] {
  const entity = parseSchemaSource(SHAPE).entities.find((e) => e.table === table);
  if (entity === undefined) throw new Error(`${table} was not read`);
  return entity.fields as unknown as Record<string, unknown>[];
}

const FLAGS = { primaryKey: false, autoIncrement: false, notNull: false, unique: false };

describe("parseSchemaSource(): new column types and modifiers", () => {
  it("names each entity by its key in the schema object, also for a const table", () => {
    const { entities } = parseSchemaSource(SHAPE);
    expect(entities.map((e) => [e.name, e.table])).toEqual([
      ["members", "users"],
      ["posts", "posts"],
    ]);
  });

  it("users: uuid key, enum values from a const, boolean default, defaultNow", () => {
    expect(fieldsOf("users")).toEqual([
      { ...FLAGS, name: "id", type: "uuid", primaryKey: true, notNull: true, defaultUuid: true },
      { ...FLAGS, name: "email", type: "text", notNull: true, unique: true },
      {
        ...FLAGS,
        name: "role",
        type: "enum",
        notNull: true,
        default: "reader",
        values: ["reader", "author", "admin"],
      },
      { ...FLAGS, name: "suspended", type: "boolean", notNull: true, default: false },
      { ...FLAGS, name: "createdAt", type: "timestamp", notNull: true, defaultNow: true },
    ]);
  });

  it("posts: references with actions, check, json type, sql default, onUpdateNow", () => {
    expect(fieldsOf("posts")).toEqual([
      { ...FLAGS, name: "id", type: "uuid", primaryKey: true, notNull: true, defaultUuid: true },
      {
        ...FLAGS,
        name: "authorId",
        type: "uuid",
        notNull: true,
        references: { table: "users", column: "id", onDelete: "cascade", onUpdate: "restrict" },
      },
      { ...FLAGS, name: "title", type: "text", notNull: true, checks: ['length("title") > 0'] },
      { ...FLAGS, name: "meta", type: "json", jsonType: "{ tags: string[] }" },
      {
        ...FLAGS,
        name: "status",
        type: "enum",
        notNull: true,
        default: "draft",
        values: ["draft", "published"],
      },
      { ...FLAGS, name: "publishedAt", type: "timestamp", defaultSql: "CURRENT_TIMESTAMP" },
      {
        ...FLAGS,
        name: "updatedAt",
        type: "timestamp",
        notNull: true,
        defaultNow: true,
        onUpdateNow: true,
      },
    ]);
  });

  it("an explicit default on a uuid replaces the generated one", () => {
    const { entities } = parseSchemaSource(
      `const t = table("t", { id: column.uuid().primaryKey().default(sql\`lower(hex(randomblob(16)))\`) });`,
    );
    expect(entities[0]?.fields[0]).toEqual({
      ...FLAGS,
      name: "id",
      type: "uuid",
      primaryKey: true,
      notNull: true,
      defaultSql: "lower(hex(randomblob(16)))",
    });
  });

  it("old kinds read exactly as before: an integer primary key is not reported not null", () => {
    const { entities } = parseSchemaSource(
      `export default createDb({ url: "a.db", schema: { todos: table("todos", {
        id: column.integer().primaryKey().autoIncrement(),
        title: column.text().notNull().default("x"),
        done: column.integer().default(0),
      }) } });`,
    );
    expect(entities).toEqual([
      {
        name: "todos",
        table: "todos",
        fields: [
          { ...FLAGS, name: "id", type: "integer", primaryKey: true, autoIncrement: true },
          { ...FLAGS, name: "title", type: "text", notNull: true, default: "x" },
          { ...FLAGS, name: "done", type: "integer", default: 0 },
        ],
      },
    ]);
  });
});

// ---------------------------------------------------------------------------
// PRD-162 task 3: where create_entity can add a table that references another
// ---------------------------------------------------------------------------

describe("parseSchemaSource(): declarations create_entity edits around", () => {
  it("reports const tables, the statement createDb is in, and the names taken", () => {
    const parsed = parseSchemaSource(SHAPE);
    expect(parsed.declarations).toEqual([
      { binding: "users", table: "users", start: SHAPE.indexOf("const users") },
      { binding: "posts", table: "posts", start: SHAPE.indexOf("const posts") },
    ]);
    expect(parsed.createDbStatementStart).toBe(SHAPE.indexOf("export default createDb"));
    expect(parsed.topLevelNames).toEqual([
      "column",
      "createDb",
      "sql",
      "table",
      "ROLES",
      "users",
      "posts",
    ]);
  });

  it("an inline table has no declaration", () => {
    const source = `export default createDb({ url: "a.db", schema: { todos: table("todos", {}) } });`;
    const parsed = parseSchemaSource(source);
    expect(parsed.declarations).toEqual([]);
    expect(parsed.createDbStatementStart).toBe(0);
  });
});

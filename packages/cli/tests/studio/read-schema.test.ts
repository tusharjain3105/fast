import { describe, expect, it } from "bun:test";

import { parseSchemaSource } from "../../src/studio/read-schema";

// ---------------------------------------------------------------------------
// PRD-162 task 1: the reader survives the new column forms (full support is task 3)
// ---------------------------------------------------------------------------

const SHAPE = `import { column, createDb, sql, table } from "@fast/core/server";

const users = table("users", {
  id: column.uuid().primaryKey(),
  email: column.text().notNull().unique(),
  role: column.enum(["reader", "author", "admin"] as const).notNull().default("reader"),
  suspended: column.boolean().notNull().default(false),
  createdAt: column.timestamp().notNull().defaultNow(),
});

const posts = table("posts", {
  id: column.uuid().primaryKey(),
  authorId: column.uuid().notNull().references(users.id, { onDelete: "cascade" }),
  title: column.text().notNull().check(sql\`length("title") > 0\`),
  meta: column.json<{ tags: string[] }>(),
  status: column.enum(["draft", "published"]).notNull().default("draft"),
  publishedAt: column.timestamp().default(sql\`CURRENT_TIMESTAMP\`),
  updatedAt: column.timestamp().notNull().defaultNow().onUpdateNow(),
});

export default createDb({ url: "app.db", schema: { users, posts } });
`;

describe("parseSchemaSource(): new column forms", () => {
  it("reads every table and column without throwing", () => {
    const { entities } = parseSchemaSource(SHAPE);
    expect(entities.map((e) => e.table)).toEqual(["users", "posts"]);
    const posts = entities[1];
    if (posts === undefined) throw new Error("posts was not read");
    expect(posts.fields.map((f) => [f.name, f.type, f.notNull])).toEqual([
      ["id", "uuid", false],
      ["authorId", "uuid", true],
      ["title", "text", true],
      ["meta", "json", false],
      ["status", "enum", true],
      ["publishedAt", "timestamp", false],
      ["updatedAt", "timestamp", true],
    ]);
    expect(posts.fields.find((f) => f.name === "status")?.default).toBe("draft");
    expect(posts.fields.find((f) => f.name === "publishedAt")?.default).toBeUndefined();
  });
});

import { join } from "node:path";

// SQLite database for the blog — @fast/core createDb ({ _db, _config }), the shape
// Fast Studio's Database panel and the `fast db:*` commands understand.
import { column, createDb, table } from "@fast/core/server";

export default createDb({
  url: join(import.meta.dir, "app.db"),
  schema: {
    users: table("users", {
      id: column.integer().primaryKey().autoIncrement(),
      email: column.text().notNull().unique(),
      passwordHash: column.text().notNull(),
      createdAt: column.text().notNull(),
    }),
    articles: table("articles", {
      id: column.integer().primaryKey().autoIncrement(),
      slug: column.text().notNull().unique(),
      title: column.text().notNull(),
      body: column.text().notNull(),
      status: column.text().notNull(), // "draft" | "published"
      author: column.text().notNull(),
      likes: column.integer().notNull(),
      createdAt: column.text().notNull(),
    }),
    comments: table("comments", {
      id: column.integer().primaryKey().autoIncrement(),
      articleId: column.integer().notNull(),
      author: column.text().notNull(),
      body: column.text().notNull(),
      createdAt: column.text().notNull(),
    }),
  },
});

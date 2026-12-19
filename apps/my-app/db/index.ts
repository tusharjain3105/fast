import { join } from "node:path";

// SQLite database via @fast/core/server's createDb. This is the shape Fast Studio's Database
// panel and the `fast db:*` commands understand ({ _db, _config }).
import { column, createDb, table } from "@fast/core/server";

import { env } from "../env";

// Conventions (createDb has no foreign keys, booleans or timestamp defaults yet):
// - ids are text (crypto.randomUUID()), so they can be made before the insert
// - `xId` columns point at another table's id
// - booleans are integers, 0 or 1
// - times are ISO 8601 text, set by the app: new Date().toISOString()

export default createDb({
  url: env.DATABASE_URL ?? join(import.meta.dir, "app.db"),
  schema: {
    todos: table("todos", {
      id: column.integer().primaryKey().autoIncrement(),
      title: column.text().notNull(),
      done: column.integer(),
    }),

    // Readers, writers and admins. A writer is a user with role "author".
    users: table("users", {
      id: column.text().primaryKey(),
      email: column.text().notNull().unique(),
      name: column.text().notNull(),
      handle: column.text().notNull().unique(), // URL slug: /authors/<handle>
      bio: column.text(),
      avatarUrl: column.text(),
      role: column.text().notNull().default("reader"), // "reader" | "author" | "admin"
      suspended: column.integer().notNull().default(0),
      createdAt: column.text().notNull(),
      status: column.text().notNull().default("pending"), // "pending" | "active"
      passwordHash: column.text(),
      emailVerifiedAt: column.text(),
    }),

    tokens: table("tokens", {
      id: column.text().primaryKey(),
      userId: column.text().notNull(), // FK -> users.id
      type: column.text().notNull(), // TokenType
      tokenHash: column.text().notNull().unique(), // SHA-256 hash of raw token
      expiresAt: column.text().notNull(),
      revokedAt: column.text(), // Set on logout or after one-time use
      createdAt: column.text().notNull(),
    }),

    categories: table("categories", {
      id: column.text().primaryKey(),
      name: column.text().notNull(),
      slug: column.text().notNull().unique(),
      description: column.text(),
    }),

    posts: table("posts", {
      id: column.text().primaryKey(),
      authorId: column.text().notNull(), // users.id
      categoryId: column.text(), // categories.id
      title: column.text().notNull(),
      slug: column.text().notNull().unique(),
      excerpt: column.text(),
      body: column.text().notNull(), // Markdown
      coverImageUrl: column.text(),
      status: column.text().notNull().default("draft"), // "draft" | "scheduled" | "published"
      featured: column.integer().notNull().default(0),
      readMinutes: column.integer(),
      issue: column.integer(), // "Issue #42"
      publishedAt: column.text(),
      createdAt: column.text().notNull(),
      updatedAt: column.text().notNull(),
    }),

    tags: table("tags", {
      id: column.text().primaryKey(),
      name: column.text().notNull(),
      slug: column.text().notNull().unique(),
    }),

    // Many-to-many: id is `${postId}:${tagId}`, so a pair can only be stored once.
    postTags: table("post_tags", {
      id: column.text().primaryKey(),
      postId: column.text().notNull(), // posts.id
      tagId: column.text().notNull(), // tags.id
    }),

    comments: table("comments", {
      id: column.text().primaryKey(),
      postId: column.text().notNull(), // posts.id
      parentId: column.text(), // comments.id, for replies
      userId: column.text(), // users.id, or null for a guest
      authorName: column.text().notNull(),
      authorEmail: column.text(),
      body: column.text().notNull(),
      status: column.text().notNull().default("pending"), // "pending" | "approved" | "spam"
      createdAt: column.text().notNull(),
    }),

    subscribers: table("subscribers", {
      id: column.text().primaryKey(),
      email: column.text().notNull().unique(),
      confirmedAt: column.text(),
      unsubscribedAt: column.text(),
      createdAt: column.text().notNull(),
    }),
  },
});

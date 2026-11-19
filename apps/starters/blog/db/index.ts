import { join } from "node:path";

// SQLite database for the blog - @fast/core createDb ({ _db, _config }), the shape
// Fast Studio's Database panel and the `fast db:*` commands understand.
import { column, createDb, table } from "@fast/core/server";

import { env } from "../env";

export default createDb({
  url: env.DATABASE_URL ?? join(import.meta.dir, "app.db"),
  schema: {
    users: table("users", {
      id: column.integer().primaryKey().autoIncrement(),
      email: column.text().notNull().unique(),
      passwordHash: column.text().notNull(),
      createdAt: column.text().notNull(),
      prefersCode: column.integer().notNull().default(0), // 1: sign in with an emailed code
      lockedAt: column.text(), // set by "No, secure my account"
      sessionsValidAfter: column.integer().notNull().default(0), // epoch ms; older sessions are signed out
    }),
    // The devices each account signed in from (flows/login.flow.ts). deviceHash is the
    // SHA-256 of the id in the browser's blog-device cookie.
    devices: table("devices", {
      userId: column.integer().notNull(),
      deviceHash: column.text().notNull(),
      label: column.text(),
      createdAt: column.text().notNull(),
      lastSeenAt: column.text().notNull(),
    }),
    // Wrong passwords and codes ("failure") and codes sent ("code") per address, for the
    // sign-in limits (lib/accounts.server.ts). at is epoch ms.
    signInEvents: table("sign_in_events", {
      email: column.text().notNull(),
      kind: column.text().notNull(),
      at: column.integer().notNull(),
      pending: column.integer().notNull().default(0),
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

import { join } from "node:path";

// SQLite database for the blog - @fast/core createDb ({ _db, _config }), the shape
// Fast Studio's Database panel and the `fast db:*` commands understand. Each table is also
// a typed API (db.articles.find(), db.users.insert()); the tables come from db/migrations/,
// so a change here goes in a new migration too (`bun run db:new <name>` creates the pair).
// The times are column.timestamp(): stored as ISO 8601 text, as before, and a Date is
// accepted on write.
import { column, createDb, table } from "@fast/core/server";

import { env } from "../env";

const users = table("users", {
  id: column.integer().primaryKey().autoIncrement(),
  email: column.text().notNull().unique(),
  passwordHash: column.text().notNull(),
  createdAt: column.timestamp().notNull(),
  prefersCode: column.boolean().notNull().default(false), // sign in with an emailed code
  lockedAt: column.timestamp(), // set by "No, secure my account"
  sessionsValidAfter: column.integer().notNull().default(0), // epoch ms; older sessions are signed out
});

// The devices each account signed in from (flows/login.flow.ts). deviceHash is the
// SHA-256 of the id in the browser's blog-device cookie.
const devices = table("devices", {
  userId: column.integer().notNull().references(users.id),
  deviceHash: column.text().notNull(),
  label: column.text(),
  createdAt: column.timestamp().notNull(),
  lastSeenAt: column.timestamp().notNull(),
});

// Wrong passwords and codes ("failure") and codes sent ("code") per address, for the
// sign-in limits (lib/sign-in-limits.ts, raw SQL in one transaction). at is epoch ms.
const signInEvents = table("sign_in_events", {
  email: column.text().notNull(),
  kind: column.text().notNull(),
  at: column.integer().notNull(),
  pending: column.integer().notNull().default(0),
});

const articles = table("articles", {
  id: column.integer().primaryKey().autoIncrement(),
  slug: column.text().notNull().unique(),
  title: column.text().notNull(),
  body: column.text().notNull(),
  status: column.enum(["draft", "published"]).notNull(),
  author: column.text().notNull(),
  likes: column.integer().notNull(),
  createdAt: column.timestamp().notNull(),
});

const comments = table("comments", {
  id: column.integer().primaryKey().autoIncrement(),
  articleId: column.integer().notNull().references(articles.id),
  author: column.text().notNull(),
  body: column.text().notNull(),
  createdAt: column.timestamp().notNull(),
});

export default createDb({
  url: env.DATABASE_URL ?? join(import.meta.dir, "app.db"),
  schema: { users, devices, signInEvents, articles, comments },
});

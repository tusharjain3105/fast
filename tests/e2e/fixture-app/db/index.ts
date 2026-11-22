// Minimal database for the Fast Studio Database panel e2e (PRD-30).
// Loaded lazily only by /__studio/api/db* endpoints — does not affect page e2e.
import { column, createDb, table } from "@fast/core/server";
import { join } from "node:path";

const users = table("users", {
  id: column.integer().primaryKey().autoIncrement(),
  email: column.text().notNull().unique(),
});

// PRD-162's column kinds, so the panel shows uuid, enum, boolean, json, timestamps and references.
const notes = table("notes", {
  id: column.uuid().primaryKey(),
  authorId: column.integer().notNull().references(users.id, { onDelete: "cascade" }),
  status: column.enum(["draft", "published"]).notNull().default("draft"),
  pinned: column.boolean().notNull().default(false),
  meta: column.json<{ tags: string[] }>(),
  updatedAt: column.timestamp().notNull().defaultNow().onUpdateNow(),
});

export default createDb({
  url: join(import.meta.dir, "studio-e2e.db"),
  schema: {
    users,
    posts: table("posts", {
      id: column.integer().primaryKey().autoIncrement(),
      title: column.text().notNull(),
      author_id: column.integer(),
    }),
    notes,
  },
});

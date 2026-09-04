// Minimal database for the Fast Studio Database panel e2e (PRD-30).
// Loaded lazily only by /__studio/api/db* endpoints — does not affect page e2e.
import { column, createDb, table } from "@fast/core/server";
import { join } from "node:path";

export default createDb({
  url: join(import.meta.dir, "studio-e2e.db"),
  schema: {
    users: table("users", {
      id: column.integer().primaryKey().autoIncrement(),
      email: column.text().notNull().unique(),
    }),
    posts: table("posts", {
      id: column.integer().primaryKey().autoIncrement(),
      title: column.text().notNull(),
      author_id: column.integer(),
    }),
  },
});

import { join } from "node:path";

// SQLite database via @fast/core/server's createDb. This is the shape Fast Studio's Database
// panel and the `fast db:*` commands understand ({ _db, _config }), and each table in the
// schema becomes a typed API: db.todos.find(), db.todos.insert() and so on.
// To add a column: add it here, `bun run db:new <name>`, write the SQL, `bun run db:migrate`.
// README.md, "Add a column", has the steps.
import { column, createDb, table } from "@fast/core/server";

import { env } from "../env";

export default createDb({
  url: env.DATABASE_URL ?? join(import.meta.dir, "app.db"),
  schema: {
    todos: table("todos", {
      id: column.uuid().primaryKey(),
      title: column.text().notNull(),
      done: column.boolean().notNull().default(false),
      createdAt: column.timestamp().notNull().defaultNow(),
    }),
  },
});

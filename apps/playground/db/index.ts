import { join } from "node:path";

// SQLite database via @fast/core/server's createDb. This is the shape Fast Studio's Database
// panel and the `fast db:*` commands understand ({ _db, _config }).
import { column, createDb, table } from "@fast/core/server";

export default createDb({
  url: join(import.meta.dir, "app.db"),
  schema: {
    todos: table("todos", {
      id: column.integer().primaryKey().autoIncrement(),
      title: column.text().notNull(),
      done: column.integer(),
    }),
  },
});

// In memory, so every test process starts empty.
import { createDb } from "@fast/core/server";

const db = createDb({ url: ":memory:" });
db._db.run("CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, text TEXT NOT NULL)");

export default db;

// An in-memory database with every migration applied and the fixture network loaded.
// RAIL_DB must be set before db/index.ts is first imported, so every test imports this first.
import { readdirSync } from "node:fs";
import { join } from "node:path";

process.env.RAIL_DB = ":memory:";

const { default: db } = await import("../../db/index");
const { loadNetwork } = await import("../../db/import/load");

const migrations = join(import.meta.dir, "..", "..", "db", "migrations");
// Recorded as `fast db:migrate` records them: the root middleware refuses a database without.
db._db.exec(
  "CREATE TABLE _migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, filename TEXT NOT NULL UNIQUE, applied_at TEXT NOT NULL)",
);
for (const file of readdirSync(migrations)
  .filter((name) => /^\d+_.*(?<!\.down)\.sql$/.test(name))
  .sort()) {
  db._db.exec(await Bun.file(join(migrations, file)).text());
  db._db.run("INSERT INTO _migrations (filename, applied_at) VALUES (?, 'test')", [file]);
}
await loadNetwork(db._db, join(import.meta.dir, "..", "fixtures", "datameet"));

export { db };

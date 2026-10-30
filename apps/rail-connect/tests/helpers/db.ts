// An in-memory database with every migration applied and the fixture network loaded.
// RAIL_DB must be set before db/index.ts is first imported, so every test imports this first.
import { readdirSync } from "node:fs";
import { join } from "node:path";

process.env.RAIL_DB = ":memory:";

const { default: db } = await import("../../db/index");
const { loadNetwork } = await import("../../db/import/load");

const migrations = join(import.meta.dir, "..", "..", "db", "migrations");
for (const file of readdirSync(migrations)
  .filter((name) => /^\d+_.*(?<!\.down)\.sql$/.test(name))
  .sort()) {
  db._db.exec(await Bun.file(join(migrations, file)).text());
}
await loadNetwork(db._db, join(import.meta.dir, "..", "fixtures", "datameet"));

export { db };

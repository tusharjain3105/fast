import type { Database } from "bun:sqlite";
import { readdirSync } from "node:fs";
import { join } from "node:path";

/** Applies every migration to a testFlow store, so steps' db.write calls find the app's tables. */
export async function migrate(database: Database): Promise<void> {
  const dir = join(import.meta.dir, "..", "..", "db", "migrations");
  for (const file of readdirSync(dir)
    .filter((name) => /^\d+_.*(?<!\.down)\.sql$/.test(name))
    .sort()) {
    database.exec(await Bun.file(join(dir, file)).text());
  }
}

// Reset the database to schema + seed before the run, in place: the dev server already has
// app.db open, and unlinking it under the server breaks every request.
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export default function globalSetup(): void {
  const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const cli = resolve(appDir, "..", "..", "packages", "cli", "src", "index.ts");
  // The production config points RAIL_DB at its own file; SQLite needs the folder to exist.
  if (process.env.RAIL_DB !== undefined)
    mkdirSync(dirname(process.env.RAIL_DB), { recursive: true });
  for (const args of [["db:migrate"], ["db:seed", "--reset"]]) {
    const result = spawnSync("bun", [cli, ...args], { cwd: appDir, stdio: "inherit" });
    if (result.status !== 0) throw new Error(`rail-connect e2e: ${args[0]} failed`);
  }
}

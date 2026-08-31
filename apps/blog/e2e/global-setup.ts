// Reset the blog DB to a known state before the e2e run: fresh schema + seed data.
import { spawnSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export default function globalSetup(): void {
  const here = dirname(fileURLToPath(import.meta.url));
  const appDir = resolve(here, "..");
  const cli = resolve(appDir, "..", "..", "packages", "cli", "src", "index.ts");

  const dbFile = join(appDir, "db", "app.db");
  if (existsSync(dbFile)) rmSync(dbFile, { force: true });

  spawnSync("bun", [cli, "db:migrate"], { cwd: appDir, stdio: "inherit" });
  spawnSync("bun", [cli, "db:seed", "--reset"], { cwd: appDir, stdio: "inherit" });
}

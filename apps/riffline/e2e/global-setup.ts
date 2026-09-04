import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Puts the end-to-end database into a known state before the suite runs.
 *
 * It empties and re-seeds rather than deleting the file. Playwright reuses an
 * already-running dev server locally, and unlinking a database that server has
 * open leaves it writing to a deleted inode: every later request fails with
 * "disk I/O error", which reads like a product bug rather than a test-harness
 * one.
 *
 * Runs under Playwright's loader, not Bun's, so no `import.meta.dir` and the
 * seed goes through a spawned `bun` rather than a direct import.
 */
export default function globalSetup(): void {
  const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const dbFile = join(appDir, "db", "e2e.db");

  const result = spawnSync("bun", [join(appDir, "db", "seed.ts"), "--reset"], {
    cwd: appDir,
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: dbFile },
  });
  if (result.status !== 0) throw new Error("riffline: e2e seed failed");
}

// Reset the blog DB to a known state before the e2e run: schema + seed data, and an
// empty mail outbox.
//
// Migrates and re-seeds in place rather than deleting the file. Playwright
// starts webServer before globalSetup, and the dev server opens app.db at boot
// when it registers articles.server.ts. Unlinking the file under it leaves the
// server on a deleted inode, and every request fails with "disk I/O error".
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { clearOutbox } from "./mailbox";

export default function globalSetup(): void {
  const here = dirname(fileURLToPath(import.meta.url));
  const appDir = resolve(here, "..");
  const cli = resolve(appDir, "..", "..", "..", "packages", "cli", "src", "index.ts");

  for (const args of [["db:migrate"], ["db:seed", "--reset"]]) {
    const result = spawnSync("bun", [cli, ...args], { cwd: appDir, stdio: "inherit" });
    if (result.status !== 0) throw new Error(`starter-blog: e2e ${args[0]} failed`);
  }
  clearOutbox();
}

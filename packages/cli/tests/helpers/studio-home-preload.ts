// Every test process keeps Studio's state (session, plan, threads, builds) in a folder of its
// own, never in the person's ~/.fast/studio. A Studio a test starts inherits it.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

if (process.env.FAST_STUDIO_HOME === undefined) {
  const home = mkdtempSync(join(tmpdir(), "fast-studio-home-"));
  process.env.FAST_STUDIO_HOME = home;
  process.on("exit", () => rmSync(home, { recursive: true, force: true }));
}

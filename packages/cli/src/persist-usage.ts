// PRD-140: whether a build should ship persist's code with the page. An app whose source never
// writes `persist:` does not pay for it; one that does gets it in the client entry, so persisted
// states set up synchronously. A `persist` option the scan cannot see (built at runtime) still
// works: the code is fetched the first time a state asks for it.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const SKIPPED = new Set(["node_modules", ".fast", ".git", "dist", "public", "test-results"]);
const SOURCE = /\.(tsx?|jsx?|mjs)$/;
const PERSIST_OPTION = /\bpersist\s*:/;

export function appUsesPersist(projectPath: string): boolean {
  const pending = [projectPath];
  while (pending.length > 0) {
    const dir = pending.pop() as string;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!SKIPPED.has(entry.name)) pending.push(join(dir, entry.name));
        continue;
      }
      if (!SOURCE.test(entry.name)) continue;
      if (PERSIST_OPTION.test(readFileSync(join(dir, entry.name), "utf8"))) return true;
    }
  }
  return false;
}

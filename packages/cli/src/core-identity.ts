// PRD-159: one @fast/core per server. The CLI reaches core through `../../core/src`, the app
// through `@fast/core`; when those are two copies, the app's state, routes and the server's
// request handling run on different modules, and a patch would reach only one of them.

import { realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";

function packageRoot(resolvedEntry: string): string {
  // `@fast/core` resolves to <root>/src/index.ts.
  return resolve(dirname(resolvedEntry), "..");
}

/**
 * Null when the app's `@fast/core` is the CLI's own (by real path), or the app resolves none;
 * otherwise the message to stop the server with.
 */
export function duplicateCoreProblem(projectPath: string, cliCoreDir: string): string | null {
  let appEntry: string;
  try {
    appEntry = Bun.resolveSync("@fast/core", projectPath);
  } catch {
    // Nothing installed for the app: its imports of @fast/core resolve to the CLI's.
    return null;
  }
  let appCore: string;
  let cliCore: string;
  try {
    appCore = realpathSync(packageRoot(appEntry));
    cliCore = realpathSync(cliCoreDir);
  } catch {
    return null;
  }
  if (Object.is(appCore, cliCore)) return null;
  return (
    `Two copies of @fast/core: the app loads ${appCore}, and @fast/cli runs ${cliCore}. ` +
    "Install @fast/cli and @fast/core at the same version side by side in the app's node_modules."
  );
}

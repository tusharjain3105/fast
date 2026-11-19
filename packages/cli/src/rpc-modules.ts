// Turning `.server.ts` files on disk into registered endpoints (PRD-47).
//
// The registry, the endpoint, the codec and the client stub all worked on their
// own. Nothing connected a file to the registry, so an rpc() call in a real app
// reached a caller that posted to an endpoint holding nothing. This is that
// wire, and it is deliberately the only one: the server learns what is callable
// by importing the built module and looking at what it exported, so the
// registry cannot disagree with what the build produced.

import { readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";

import { rpcIdStamps } from "../../core/src/rpc/marker";
import { registerRpcModule } from "../../core/src/rpc/registry";
import { embeddedApp } from "./embedded-app";
import { isServerModuleSpecifier } from "./server-modules";

// A dependency's own server module is not this project's endpoint, and a built
// copy would register the same function twice under a second path.
const SKIP = new Set(["node_modules", ".git", ".fast", "dist", ".next", "coverage"]);

/**
 * The name both sides hash to derive an id.
 *
 * Identical to what the client build passes to the stub generator. A mismatch
 * here is a call that can never be answered, and it surfaces as a 400 with no
 * explanation, so the derivation lives in one place.
 */
export function moduleNameFor(projectPath: string, filePath: string): string {
  if (!filePath.startsWith(projectPath)) return filePath;
  return filePath.slice(projectPath.length).replace(/^[/\\]/, "");
}

/**
 * A `.server` module's source as the server loads it (PRD-49): with each `rpc()` export
 * stamped with its wire id, so `<Form>` names the function it was given whichever copy
 * of the module that came from. `filePath` may be the real path of a symlinked project.
 */
export function withRpcIds(projectPath: string, filePath: string, source: string): string {
  let name = moduleNameFor(projectPath, filePath);
  if (Object.is(name, filePath)) {
    try {
      name = moduleNameFor(realpathSync(projectPath), filePath);
    } catch {
      // No real path to try: the absolute path stands, as moduleNameFor leaves it.
    }
  }
  return source + rpcIdStamps(name, source);
}

/** A loader that stamps rpc ids on `.server` modules, for the server's own builds. */
export function rpcIdsPlugin(
  projectPath: string,
  compileTsx: (path: string, source: string) => string,
): import("bun").BunPlugin {
  return {
    name: "fast-rpc-ids",
    setup(build) {
      build.onLoad({ filter: /\.server\.(tsx|ts|jsx|js|mjs)(\?.*)?$/ }, async (args) => {
        const path = args.path.split("?")[0] as string;
        const source = withRpcIds(projectPath, path, await Bun.file(path).text());
        if (path.endsWith(".tsx")) return { contents: compileTsx(path, source), loader: "tsx" };
        const loader = path.endsWith(".jsx") ? "jsx" : path.endsWith(".ts") ? "ts" : "js";
        return { contents: source, loader };
      });
    },
  };
}

/** Every `.server.*` module under `root`, at any depth. */
export function findServerModules(root: string): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      // Unreadable, or not a directory. A missing folder is not a reason to
      // fail server start.
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP.has(entry.name)) walk(full);
        continue;
      }
      // The same matcher the client build uses, so the two cannot disagree
      // about which files are server modules.
      if (isServerModuleSpecifier(full)) found.push(full);
    }
  };
  walk(root);
  return found.sort();
}

/**
 * Imports every server module under `projectPath` and registers its `rpc()`
 * exports.
 *
 * A module that fails to import is reported and skipped rather than taking the
 * server down: one broken file should not make every other endpoint disappear.
 */
export async function registerServerModules(
  projectPath: string,
  onError?: (moduleName: string, error: unknown) => void,
): Promise<number> {
  let count = 0;
  // A compiled binary carries its server modules, already evaluated (PRD-152).
  const embedded = embeddedApp();
  if (embedded !== null) {
    for (const [moduleName, exports] of Object.entries(embedded.serverModules)) {
      registerRpcModule(moduleName, exports);
      count++;
    }
    return count;
  }
  for (const filePath of findServerModules(projectPath)) {
    const moduleName = moduleNameFor(projectPath, filePath);
    try {
      // Cache-busted so a dev-server re-registration picks up the edited file
      // rather than the copy the module registry already holds.
      const module = (await import(`${filePath}?rpc=${Date.now()}`)) as Record<string, unknown>;
      registerRpcModule(moduleName, module);
      count++;
    } catch (error: unknown) {
      onError?.(moduleName, error);
    }
  }
  return count;
}

import { generateServerModuleStub } from "../../core/src/stubs/server-module";

/**
 * `*.server.ts` handling for client builds.
 *
 * A module marked `.server.` is where the database handle, the session secret
 * and the password hashing live. It must never reach the browser. The client
 * build replaces it with stand-ins carrying the same export names, so the
 * importing module still links and every export throws on first use.
 *
 * The marker is a convention rather than an analysis: the alternative is
 * walking the import graph and dropping everything reachable only from a
 * stripped handler, which has to reason about side-effectful imports,
 * re-exports and shared helpers. The convention buys most of the safety for a
 * fraction of the work, and it is visible at the import site, so a reader can
 * see which imports are server-only without consulting the bundler.
 */

// The marker must be the final segment before the extension, and the extension
// is optional because an import specifier is usually written without one.
// Deliberately tight: `observer.ts`, `myserver.ts`, `server.ts` and a directory
// called `server/` are all ordinary modules, and stubbing one of those would
// fail in the browser for a reason nobody would guess.
const SERVER_MODULE = /(^|[/\\])[^/\\]+\.server(\.(tsx|ts|jsx|js))?$/;

export function isServerModuleSpecifier(specifier: string): boolean {
  return SERVER_MODULE.test(specifier);
}

/**
 * The export names of a server module, read from its source.
 *
 * The stub has to declare exactly these names: a missing one fails the build
 * with "export not found", which is a worse error than the runtime message the
 * stub produces. Bun's transpiler scan is used rather than a full parse because
 * only the names are needed.
 */
export function serverModuleExportNames(source: string): string[] {
  try {
    return [...new Bun.Transpiler({ loader: "tsx" }).scan(source).exports];
  } catch {
    // A server module that does not parse should fail the server build with its
    // own error, not crash the client build from inside the stub generator.
    return [];
  }
}

/** The client-side source that replaces a server module. */
export function buildServerModuleStub(
  moduleName: string,
  source: string,
  helperSpecifier?: string,
): string {
  // The source is passed through so the generator can see which exports were
  // wrapped in rpc(): those become callers, the rest keep throwing.
  return generateServerModuleStub(
    moduleName,
    serverModuleExportNames(source),
    helperSpecifier,
    source,
  );
}

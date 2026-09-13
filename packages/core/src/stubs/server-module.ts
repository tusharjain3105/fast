// Client-side stand-in for a `*.server.ts` module.
//
// A module marked `.server.` must not reach the browser: it is where the
// database handle, the session secret and the password hashing live. The client
// build replaces it with stand-ins carrying the same export names, so the
// importing module still links, and every one of them throws the moment it is
// touched.
//
// Throwing beats exporting undefined. An undefined export fails later and
// somewhere else, as "cannot read property of undefined", with nothing pointing
// at the real cause. This fails at the first access and names the file.

import { rpcExportNames, rpcId } from "../rpc/marker";

export { rpcClient } from "../rpc/client";

/** Marks a value as a server-module stand-in, so the build can assert on it. */
export const SERVER_STUB = Symbol.for("fast.serverOnlyStub");

function refuse(moduleName: string, exportName: string): never {
  throw new Error(
    `"${exportName}" comes from ${moduleName}, which is server-only and was ` +
      `replaced with a stub in the client build. Move this call to a route ` +
      `handler or a server function, or move the value out of a .server module ` +
      `if the browser genuinely needs it.`,
  );
}

/**
 * A stand-in for one export of a server-only module.
 *
 * Callable, constructable and property-readable, all of which throw. Inspection
 * does not: `typeof`, string coercion and `Symbol.toStringTag` answer normally
 * so a devtools console can display the value on hover without the act of
 * looking at it raising. Turning one bug into an unusable debugging session is
 * not a good trade.
 */
export function serverOnly(moduleName: string, exportName: string): unknown {
  const describe = `[server-only ${exportName} from ${moduleName}]`;

  const target = function serverOnlyStub(): never {
    refuse(moduleName, exportName);
  };

  return new Proxy(target, {
    get(_t, property) {
      if (property === SERVER_STUB) return true;
      // Inspection paths, deliberately silent.
      if (property === Symbol.toStringTag) return describe;
      if (property === Symbol.toPrimitive) return () => describe;
      if (property === "toString") return () => describe;
      if (property === "name") return exportName;
      if (property === "then") return undefined; // not a thenable; await must not hang
      refuse(moduleName, exportName);
    },
    apply() {
      refuse(moduleName, exportName);
    },
    construct() {
      refuse(moduleName, exportName);
    },
    has(_t, property) {
      return property === SERVER_STUB;
    },
  });
}

/**
 * Generates the client-side source for a server module.
 *
 * `exportNames` comes from scanning the real file, so the stub declares exactly
 * the names the importer expects and nothing else. A missing name would fail
 * the build with "export not found", which is a worse error than the runtime
 * one this produces.
 */
export function generateServerModuleStub(
  moduleName: string,
  exportNames: readonly string[],
  helperSpecifier = "@fast/core/stubs/server-module",
  source?: string,
): string {
  // An export wrapped in rpc() is the one thing the browser is allowed to reach
  // back through, so it becomes a caller instead of a stand-in. Everything else
  // in the file, including a helper sitting right beside it, keeps throwing.
  const callable =
    source === undefined
      ? new Set<string>()
      : new Set(rpcExportNames(source).filter((name) => exportNames.includes(name)));

  const helpers = callable.size > 0 ? "rpcClient, serverOnly" : "serverOnly";
  const lines = [`import { ${helpers} } from ${JSON.stringify(helperSpecifier)};`];

  for (const name of exportNames) {
    if (callable.has(name) && name !== "default") {
      const id = JSON.stringify(rpcId(moduleName, name));
      lines.push(`export const ${name} = rpcClient(${id});`);
      continue;
    }
    const call = `serverOnly(${JSON.stringify(moduleName)}, ${JSON.stringify(name)})`;
    lines.push(name === "default" ? `export default ${call};` : `export const ${name} = ${call};`);
  }
  return `${lines.join("\n")}\n`;
}

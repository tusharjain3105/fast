// What the server will answer to (PRD-47).
//
// This is the allowlist. An id that is not in here cannot be invoked, and the
// only thing that puts an id in here is an export that was wrapped in `rpc()`.
// Forgetting the wrapper therefore fails closed.
//
// Filled by importing each `.server.ts` module at server start and looking at
// what it exported, rather than by a compiler pass. One mechanism, in one
// place, and the registry cannot disagree with what the build produced because
// it is reading the built module.

import type { StandardSchemaV1 } from "../socket/standard-schema";
import { _nameRpc, rpcIdOf } from "./id";
import { isRpc, rpcId, rpcSchemaOf } from "./marker";

export interface RpcEntry {
  /** The wrapped function itself. */
  readonly fn: (...args: unknown[]) => Promise<unknown>;
  /** `path#export`, for log lines. Never sent to a client. */
  readonly describe: string;
  /** Where the function was defined. Selects its middleware chain (PRD-48). */
  readonly modulePath: string;
  /** From `rpc(schema, fn, { response })`: the schemas and the function they guard (PRD-145). */
  readonly checked?: {
    readonly args?: StandardSchemaV1;
    readonly response?: StandardSchemaV1;
    readonly fn: (...args: unknown[]) => unknown;
  };
}

const entries = new Map<string, RpcEntry>();
// Which ids each module contributed, so re-registering can remove the ones it
// no longer exports rather than leaving them answering requests.
const byModule = new Map<string, string[]>();

/** Resets everything. Tests, and a dev server starting over. */
export function _clearRpcRegistry(): void {
  entries.clear();
  byModule.clear();
}

/**
 * Registers every `rpc()` export of one module.
 *
 * Replaces that module's previous registration rather than adding to it. A dev
 * server re-imports a module on every save, and an export that stopped being
 * wrapped, or stopped existing, has to stop being reachable.
 */
export function registerRpcModule(modulePath: string, module: Record<string, unknown>): void {
  for (const id of byModule.get(modulePath) ?? []) entries.delete(id);

  const ids: string[] = [];
  for (const [exportName, value] of Object.entries(module)) {
    if (!isRpc(value)) continue;
    const id = rpcId(modulePath, exportName);
    // Where the server build did not stamp it (a test, a module loaded around the
    // transform), the registered copy still knows its id.
    if (rpcIdOf(value) === undefined) _nameRpc(value, id);
    entries.set(id, {
      fn: value as RpcEntry["fn"],
      describe: `${modulePath}#${exportName}`,
      modulePath,
      checked: rpcSchemaOf(value),
    });
    ids.push(id);
  }
  byModule.set(modulePath, ids);
}

/**
 * The entry for `id`, or undefined.
 *
 * Undefined rather than a throw, because the endpoint answers an unknown id and
 * a malformed payload identically: distinguishing them lets a caller probe for
 * what exists.
 */
export function lookupRpc(id: string): RpcEntry | undefined {
  return entries.get(id);
}

/** Every registered id. Diagnostics and tests. */
export function registeredRpcIds(): string[] {
  return [...entries.keys()];
}

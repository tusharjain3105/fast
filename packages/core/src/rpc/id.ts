// The wire id a server function carries on itself (PRD-49), so a form can name its action
// in a hidden input on the server and in the browser alike.
//
// On a global symbol, and in a module with no imports, because three different copies
// stamp it: the browser caller (rpcClient), the server build's transform of a `.server`
// module, and the registry. The server's copy of a module is not always the instance the
// registry imported, so the id cannot be looked up by identity.

const RPC_ID = Symbol.for("fast.rpc.id");

/** The id `/__fast/rpc` knows `fn` by, or undefined when nothing stamped one on it. */
export function rpcIdOf(fn: unknown): string | undefined {
  if (typeof fn !== "function") return undefined;
  const id = (fn as unknown as Record<symbol, unknown>)[RPC_ID];
  return typeof id === "string" ? id : undefined;
}

/** Stamps `id` on `fn`. Internal to Fast: the build and the registry call it. */
export function _nameRpc(fn: unknown, id: string): void {
  if (typeof fn !== "function") return;
  Object.defineProperty(fn, RPC_ID, { value: id, configurable: true, enumerable: false });
}

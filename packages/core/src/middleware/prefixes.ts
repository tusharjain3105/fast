// The covered prefixes the server ships to the client (PRD-48).
//
// Set by the server from its own scan and embedded in every page's bootstrap
// state, so the client learns which navigations must reach the server from
// the same source the server decides with.

/** The bootstrap-state key the prefixes travel under. */
export const MIDDLEWARE_PREFIXES_KEY = "__fastMiddlewarePrefixes";

let prefixes: readonly string[] = [];

/** Called by the server at start and on every rescan. Internal. */
export function _setMiddlewarePrefixes(next: readonly string[]): void {
  prefixes = [...next];
}

export function middlewarePrefixes(): readonly string[] {
  return prefixes;
}

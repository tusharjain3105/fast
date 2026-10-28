// The request a server read belongs to, so a compute() or a module-level query()
// keeps one value per request instead of one per process (PRD-117). The SSR
// layer installs the probe; the browser never does.

let probe: () => object | undefined = () => undefined;

// Stands for "no request" on the server: module init, a build, a test.
const OUTSIDE_REQUEST: object = {};

/**
 * Bumped by every write a server signal accepts: Fast's own (_setSSRUrl, a
 * query's result) and, under `constantState: false`, the app's. Server computes
 * track nothing, so a compute run before the write runs again after it.
 */
export let serverWriteGeneration = 0;

/** Set by ssr/render.ts, which owns the request scope. */
export function _setRequestKeyProbe(next: () => object | undefined): void {
  probe = next;
}

/** An object identifying the current server request, or one shared by all code outside a request. */
export function currentRequestKey(): object {
  return probe() ?? OUTSIDE_REQUEST;
}

/** True inside a server request scope. */
export function insideRequest(): boolean {
  return probe() !== undefined;
}

/** Called when a server signal accepts a write. */
export function _serverSignalWritten(): void {
  serverWriteGeneration++;
}

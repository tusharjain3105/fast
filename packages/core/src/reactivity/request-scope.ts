// The request a server read belongs to, so a compute() or a module-level query()
// keeps one value per request instead of one per process (PRD-117). The SSR
// layer installs the probe; the browser never does.

let probe: () => object | undefined = () => undefined;

// Stands for "no request" on the server: module init, a build, a test. Replaced
// whenever Fast writes one of its own server signals (_setSSRUrl), the only
// server writes there are, so a compute read outside a request sees them.
let outsideRequest: object = {};

/** Set by ssr/render.ts, which owns the request scope. */
export function _setRequestKeyProbe(next: () => object | undefined): void {
  probe = next;
}

/** An object identifying the current server request, or the current outside-request epoch. */
export function currentRequestKey(): object {
  return probe() ?? outsideRequest;
}

/** True inside a server request scope. */
export function insideRequest(): boolean {
  return probe() !== undefined;
}

/** Called when a server-writable signal changes on the server. */
export function _serverSignalWritten(): void {
  outsideRequest = {};
}

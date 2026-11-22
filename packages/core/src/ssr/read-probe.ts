// PRD-160: where a render notes a request read or a data load that no request
// wrapper sees (the url store, query(), rpc(), a database read, Fast.server).
//
// Imported by browser code too, so it imports nothing: request-reads.ts installs
// the probe only while a strict tracked render runs, and every other call is one
// null check.

export type RenderReadKind = "request" | "load";

type Probe = (kind: RenderReadKind, what: string) => void;

let probe: Probe | null = null;

/** Installed by request-reads.ts for the length of a strict tracked render. Internal. */
export function _setRenderReadProbe(next: Probe | null): void {
  probe = next;
}

/** True while a strict tracked render runs anywhere: a caller can skip building `what`. */
export function _renderReadProbeActive(): boolean {
  return probe !== null;
}

/** Notes a read for the strict tracked render this call runs in, if any. Internal. */
export function _noteRenderRead(kind: RenderReadKind, what: string): void {
  if (probe !== null) probe(kind, what);
}

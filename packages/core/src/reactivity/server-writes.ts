// PRD-117: on the server, state() and store() are constants. A write keeps the
// declared initial value, so no request can see another's, a cached page holds
// only what every visitor shares, and the browser hydrates from the very values
// the server rendered. Per-request output comes from url, loader data, query()
// and props; reactivity is the browser's job.
//
// The check sits in each setter behind `isSSR`, so the browser pays one false
// boolean per write and nothing else.

import { currentRequestKey, insideRequest } from "./request-scope";
import { _callerLocation } from "./shared-state";

type Kind = "state" | "store" | "searchParam";

const DOCS_URL =
  "https://github.com/tusharjain3105/fast/blob/main/docs/reactivity/server-and-shared-state.mdx";

/** False only under `server: { constantState: false }`: process-wide mutable server state. */
export let constantState = true;

let warnEnabled = false;
// Framework-owned signals (the server's url, a query's result) are written by
// Fast itself while it answers a request; they are made inside _serverWritable.
let writableDepth = 0;
// Keyed by the line that wrote: `fast dev` re-imports a route module per request,
// so one line makes a new signal each time.
const warnedSites = new Set<string>();

export function _setConstantState(on: boolean): void {
  constantState = on;
}

/** `fast dev` turns this on; production ignores server writes silently. */
export function _setServerWriteWarning(on: boolean): void {
  warnEnabled = on;
}

export function _resetServerWriteWarnings(): void {
  warnedSites.clear();
}

/** Signals made while `fn` runs keep accepting writes on the server. Internal to Fast. */
export function _serverWritable<T>(fn: () => T): T {
  writableDepth++;
  try {
    return fn();
  } finally {
    writableDepth--;
  }
}

/** Asked once, when a signal is made. */
export function _makingServerWritable(): boolean {
  return writableDepth > 0;
}

function message(kind: Kind, member: string | undefined, site: string | null): string {
  const what = member === undefined ? `${kind}()` : `${kind}() member "${member}"`;
  return (
    `[fast] ${kind}() written on the server: the write is ignored.\n` +
    `  ${what} written at ${site ?? "(unknown)"}\n` +
    `  On the server state() and store() keep their initial value, so one visitor's value never reaches another's page.\n` +
    `  For a per-request value read url, loader data or a query(); to change it, write it in the browser (an event handler, onMount).\n` +
    `  See ${DOCS_URL}\n` +
    `  Silence it with dev: { warnSharedState: false } in fast.config.ts.`
  );
}

/**
 * A `fast dev` warning printed once per call site: the first frame outside Fast.
 * Shares the server-write warning's switch.
 */
export function devWarnOnce(message: (site: string | null) => string): void {
  if (!warnEnabled) return;
  const site = _callerLocation(new Error().stack, true);
  // By line: `{ href: url.href, query: url.query }` is one call site to a reader.
  const key = `site:${site?.replace(/:\d+$/, "") ?? message(null)}`;
  if (warnedSites.has(key)) return;
  warnedSites.add(key);
  console.warn(message(site));
}

// The sites whose writes a request ignored, shipped to the browser in `fast dev`
// so a hydration mismatch can name its likely cause (PRD-118).
export const IGNORED_WRITES_KEY = "__fastIgnoredWrites";
const ignoredByRequest = new WeakMap<object, string[]>();
const MAX_IGNORED_SITES = 5;

function recordIgnoredSite(site: string): void {
  if (!insideRequest()) return;
  const key = currentRequestKey();
  const sites = ignoredByRequest.get(key) ?? [];
  if (sites.length === 0) ignoredByRequest.set(key, sites);
  if (sites.length < MAX_IGNORED_SITES && !sites.includes(site)) sites.push(site);
}

/** The write sites the current request ignored, first first. Empty outside `fast dev`. */
export function _ignoredServerWriteSites(): readonly string[] {
  if (!insideRequest()) return [];
  return ignoredByRequest.get(currentRequestKey()) ?? [];
}

/** Called by a setter that dropped a server write. Warns once per write site in `fast dev`. */
export function ignoredServerWrite(kind: Kind, member?: string): void {
  if (!warnEnabled) return;
  const site = _callerLocation(new Error().stack, true);
  if (site !== null) recordIgnoredSite(site);
  const key = site ?? `${kind}:${member ?? ""}`;
  if (warnedSites.has(key)) return;
  warnedSites.add(key);
  console.warn(message(kind, member, site));
}

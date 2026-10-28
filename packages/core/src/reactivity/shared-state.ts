// Dev-only (PRD-116): a state() or store() created outside any render is one
// object per server process, so a write to it during a server render leaks into
// every other request's render. `fast dev` turns this on; nothing else does.
//
// The decision is made once, when the signal is created. A signal created while
// this is off, or inside a render, gets no guard and its write path is the plain
// one, so `fast start` pays one boolean test per signal and nothing per write.

import { isSSR } from "./env";
import { constantState } from "./server-writes";

type Kind = "state" | "store";

const DOCS_URL =
  "https://github.com/tusharjain3105/fast/blob/main/docs/reactivity/server-and-shared-state.mdx";

let enabled = false;
let inServerRender: () => boolean = () => false;
let checks = 0;
// Keyed by where the signal was made: dev re-imports a route module per request,
// which makes a new signal at the same line each time.
const warned = new Set<string>();

export function _setSharedStateWarning(on: boolean): void {
  enabled = on;
}

/** Set by ssr/render.ts, which owns the request scope a render runs in. */
export function _setRenderScopeProbe(probe: () => boolean): void {
  inServerRender = probe;
}

export function _resetSharedStateWarnings(): void {
  warned.clear();
}

/** Test seam: how many guarded writes have run, to prove an unguarded one runs none. */
export function _sharedStateChecks(): number {
  return checks;
}

// Frames inside Fast itself are not where the developer made or wrote the signal.
function isFrameworkFrame(file: string): boolean {
  return file.includes("/packages/core/src/") || file.includes("/@fast/core/");
}

function displayPath(file: string): string {
  const cwd = typeof process === "undefined" ? "" : `${process.cwd()}/`;
  return cwd !== "/" && file.startsWith(cwd) ? file.slice(cwd.length) : file;
}

/**
 * The first frame outside Fast. With `preferApp`, the first one outside
 * node_modules when there is one: a library writing shared state for the app is
 * not where the app can fix it.
 */
export function _callerLocation(stack: string | undefined, preferApp = false): string | null {
  let first: string | null = null;
  for (const line of (stack ?? "").split("\n").slice(1)) {
    // The path starts at the first absolute path after a space, `(` or `@` and runs to
    // the last `:line:col`, so folders with parentheses like routes/(auth)/ stay in it.
    // It never crosses a `:line:col)`: an eval frame nests one location inside another
    // and names no single file, so it is skipped.
    const match = /(?:^|[\s(@])((?:file:\/\/)?\/(?:(?!:\d+:\d+\)).)*):(\d+):(\d+)\)?\s*$/.exec(
      line,
    );
    if (match === null) continue;
    const file = match[1].replace(/^file:\/\//, "").replace(/\?.*$/, "");
    if (isFrameworkFrame(file)) continue;
    const location = `${displayPath(file)}:${match[2]}:${match[3]}`;
    if (!preferApp || !file.includes("/node_modules/")) return location;
    first ??= location;
  }
  return first;
}

function message(kind: Kind, created: string | null, written: string | null): string {
  return (
    `[fast] Shared ${kind}() written during a server render.\n` +
    `  ${kind}() created at ${created ?? "(unknown)"} is module-level: one value shared by every request.\n` +
    `  written at ${written ?? "(unknown)"} while rendering, so this value leaks into other visitors' pages.\n` +
    `  Derive it from the URL or loader data, create it inside the component, or write it only in the browser.\n` +
    `  See ${DOCS_URL}\n` +
    `  Silence it with dev: { warnSharedState: false } in fast.config.ts.`
  );
}

/**
 * Called once when a state() or store() is made. Returns null, so the signal
 * keeps its plain write path, unless the warning is on and this is a server
 * signal made outside any render.
 */
export function sharedStateGuard(kind: Kind): (() => void) | null {
  // Under PRD-117's constant server state a write cannot leak; this guard is the
  // warning for the `server: { constantState: false }` off switch only.
  if (!enabled || constantState || !isSSR || inServerRender()) return null;
  const created = _callerLocation(new Error().stack);
  let done = false;
  return () => {
    checks++;
    if (done || !inServerRender()) return;
    done = true;
    if (created !== null) {
      if (warned.has(created)) return;
      warned.add(created);
    }
    console.warn(message(kind, created, _callerLocation(new Error().stack, true)));
  };
}

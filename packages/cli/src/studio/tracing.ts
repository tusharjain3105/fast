// Which dev-server requests become Studio traces, and the wrapper that records
// them (PRD-81).
//
// Only what the app answers is traced. Studio polling itself, HMR, and the
// stream of module and asset requests a dev page makes would bury the requests
// a developer is looking for.

import { annotateTrace, runTraced, TRACE_HEADER } from "../../../core/src/server/trace";

/** "a=1; b=2" → "a, b". Values never leave this function. */
function cookieNames(header: string | null): string {
  if (header === null) return "";
  return header
    .split(";")
    .map((pair) => pair.split("=", 1)[0]?.trim() ?? "")
    .filter((name) => name !== "")
    .join(", ");
}

// /@fast/... serves framework source, /.fast/ build output.
const FRAMEWORK_PREFIXES = ["/@", "/.fast/"];

function hasPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`);
}

export function isTracedRequest(req: Request, skipPrefixes: readonly string[]): boolean {
  if (req.headers.get("upgrade")?.toLowerCase() === "websocket") return false;
  const { pathname } = new URL(req.url);
  if (skipPrefixes.some((prefix) => hasPrefix(pathname, prefix))) return false;
  if (FRAMEWORK_PREFIXES.some((prefix) => pathname.startsWith(prefix))) return false;
  // A dot in the last segment is a module or asset: page routes never have one.
  const last = pathname.slice(pathname.lastIndexOf("/") + 1);
  return !last.includes(".");
}

type MaybeResponse = Response | void | undefined;
type Fetch = (req: Request, server: unknown) => Promise<MaybeResponse> | MaybeResponse;

/** Returns `options` with its fetch recording a trace for each app request. */
export interface TracingHooks {
  /** Runs before each app request; a Playground dry run holds requests here. */
  beforeApp?: (req: Request) => Promise<void>;
  /**
   * Called with copies of a traced request and its response once the response is
   * on its way (PRD-83). The copies are the hook's to read; the app's are untouched.
   */
  afterResponse?: (traceId: string, req: Request, res: Response) => void;
}

export function withTracing<T extends { fetch?: unknown }>(
  options: T,
  skipPrefixes: readonly string[],
  hooks: TracingHooks = {},
): T {
  const inner = options.fetch as Fetch;
  const fetch: Fetch = async (req, server) => {
    if (!isTracedRequest(req, skipPrefixes)) return inner(req, server);
    const { pathname } = new URL(req.url);
    // Cloned before the app reads the body, which it can do only once.
    const requestCopy = hooks.afterResponse === undefined ? null : req.clone();
    const res = await runTraced({ method: req.method, path: pathname }, async () => {
      await hooks.beforeApp?.(req);
      const cookies = cookieNames(req.headers.get("cookie"));
      if (cookies !== "") annotateTrace({ attrs: { cookies } });
      // Upgrades are filtered above, so a traced request always gets a response.
      return (await inner(req, server)) ?? new Response(null, { status: 204 });
    });
    const id = res.headers.get(TRACE_HEADER);
    if (requestCopy !== null && id !== null) {
      try {
        hooks.afterResponse?.(id, requestCopy, res.clone());
      } catch {
        // Details are a dev nicety; failing to copy a body must not fail the request.
      }
    }
    return res;
  };
  return { ...options, fetch };
}

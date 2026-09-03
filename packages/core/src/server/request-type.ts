export type RequestType = "html" | "nav" | "api";

/**
 * Classifies an incoming request so a single URL can serve three audiences:
 *
 *   - "nav"  - Fast client-side navigation (X-Fast-Nav: 1) -> JSON partial
 *   - "api"  - programmatic consumer -> route handler
 *   - "html" - a browser document request -> full SSR HTML
 *
 * The decision reads `Sec-Fetch-Dest` before `Accept`, because Accept cannot
 * tell a document request from a fetch(). Measured against a real browser:
 *
 *   navigation                  Accept: text/html,...     Sec-Fetch-Dest: document
 *   fetch(url)                  Accept: * / *             Sec-Fetch-Dest: empty
 *   fetch(url, {Accept: json})  Accept: application/json  Sec-Fetch-Dest: empty
 *
 * The middle row is why this exists. An Accept-only rule reads a bare fetch()
 * as a document request and hands it HTML. That stayed hidden while handlers
 * lived under /api/* with no page competing for the URL; once one file serves
 * both, it is wrong on every call that forgets a header.
 *
 * Sec-Fetch-Dest is a Fetch Metadata header the browser sets itself and cannot
 * be spoofed by page script, so it is the browser's own account of what the
 * request is for. Only a top-level `document` wants HTML; every other
 * destination (empty, iframe, worker, script) is a programmatic consumer here.
 *
 * Accept remains the fallback for clients that send no Sec-Fetch-* headers at
 * all: curl, server-to-server callers, and browsers predating the header. An
 * empty value counts as absent, so a proxy that strips the value without
 * dropping the header cannot flip every navigation to JSON.
 *
 * `Request.headers.get()` is case-insensitive per the Fetch spec, so header
 * name casing is handled for free.
 */
export function getRequestType(request: Request): RequestType {
  // A Fast navigation is itself a fetch(), so it carries Sec-Fetch-Dest: empty.
  // It asks for the nav partial rather than the API response, and says so
  // explicitly, which is why this outranks everything below.
  if (request.headers.get("x-fast-nav") === "1") return "nav";

  const destination = request.headers.get("sec-fetch-dest");
  if (destination !== null && destination !== "") {
    return destination === "document" ? "html" : "api";
  }

  const accept = request.headers.get("accept") ?? "";
  if (accept.includes("application/json")) return "api";

  return "html";
}

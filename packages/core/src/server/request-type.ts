export type RequestType = "html" | "nav" | "api";

/**
 * Classifies an incoming request so a single URL can serve three audiences:
 *
 *   - "nav"  — Fast client-side navigation (X-Fast-Nav: 1) → JSON partial
 *   - "api"  — programmatic consumer (Accept: application/json) → route.ts handler
 *   - "html" — a browser document request (default) → full SSR HTML
 *
 * X-Fast-Nav takes precedence: a Fast navigation always sets it explicitly even
 * though the underlying fetch may also send an application/json Accept header.
 *
 * `Request.headers.get()` is case-insensitive per the Fetch spec, so header
 * name casing is handled for free.
 */
export function getRequestType(request: Request): RequestType {
  if (request.headers.get("x-fast-nav") === "1") return "nav";

  const accept = request.headers.get("accept") ?? "";
  if (accept.includes("application/json")) return "api";

  return "html";
}

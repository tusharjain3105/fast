// Redirects, and why they need special handling on a Fast navigation (PRD-48).

/** The statuses a browser treats as a redirect. */
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/**
 * A redirect, for a middleware that wants one.
 *
 * A convenience over `Response.redirect`, exported for symmetry with the
 * `redirect()` that `GuardFn` uses. Nothing depends on callers reaching for it:
 * `isRedirectResponse` recognises by shape, so a redirect built any other way
 * behaves identically.
 */
export function redirectResponse(url: string, status = 302): Response {
  return new Response(null, { status, headers: { location: url } });
}

/**
 * True for any response that will send a browser somewhere else.
 *
 * By shape rather than by a marker property, because a marker would mean a
 * redirect built the obvious way silently skipped the rewrite below — and the
 * symptom of that is a login form appearing inside the page the user was
 * already on, which reads as a rendering bug.
 */
export function isRedirectResponse(response: Response): boolean {
  if (!REDIRECT_STATUSES.has(response.status)) return false;
  return response.headers.get("location") !== null;
}

/**
 * The same redirect, in the shape a Fast navigation can act on.
 *
 * `fetch` follows a 302 transparently, so a client navigation would receive the
 * destination's partial and swap it into the current outlet without ever
 * learning a redirect happened. Answering 200 with the target makes the
 * redirect visible to code that can perform a real navigation.
 */
export function toNavRedirect(response: Response): Response {
  return Response.json({ redirect: response.headers.get("location") ?? "/" }, { status: 200 });
}

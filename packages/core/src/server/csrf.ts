// PRD-78 FR4: CSRF tokens for form posts.
//
// A cross-site page can send a form (form-encoded, multipart or text/plain) or an untyped
// body with no preflight, and the browser attaches the visitor's cookies. Fast puts a
// random token in a cookie and the same token in the form (or the X-Fast-Csrf header); an
// unsafe request must carry both, matching. The attacker's page can neither read the
// cookie (HttpOnly, another origin) nor, in production, set it (__Host- binds it to this
// host, over https, at Path=/). No secret to configure. With @fast/session's database
// adapter, the token also names the session it was issued for.

import { _isPrebuild } from "../ssr/prebuild";
import { serverStorage } from "./context";
import { _markCsrfIssued, parseCookieHeader } from "./cookie";
import { _responseScope } from "./response-scope";

/** The form field a post carries its token in. */
export const CSRF_FIELD = "_csrf";

/** The header script on the page sends the token in, for a request with no form body. */
export const CSRF_HEADER = "x-fast-csrf";

/** The cookie holding the visitor's token in production, or over https. */
export const CSRF_COOKIE = "__Host-fast-csrf";

// Over plain http in development: Safari refuses a Secure cookie on http://localhost, and
// __Host- requires Secure, so dev form posts would all be refused there.
const DEV_CSRF_COOKIE = "fast-csrf";

// @fast/session's cookie, named here because core does not depend on the package.
const SESSION_COOKIE = "fast_session";

// The database adapter's cookie is the session's id, a UUID that stays put while the
// session lives. The cookie adapter's is a signed token rewritten with the data, so a
// token bound to it would fail every form open across a session write (decision 1b).
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// 32 random bytes: 43 base64url characters, then the session binding when there is one.
const TOKEN = /^[A-Za-z0-9_-]{43}(?:\.[A-Za-z0-9_-]{22})?$/;

// What a cross-site page can send without a preflight: a form, multipart, text/plain,
// or a body with no Content-Type at all (fetch with no-cors and an untyped Blob).
const CHECKED_TYPES = new Set([
  "application/x-www-form-urlencoded",
  "multipart/form-data",
  "text/plain",
]);

// GET, HEAD and OPTIONS must not change anything, so only these are checked.
const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

// A cross-site page can send a POST, bodyless or not, with no preflight. It cannot send
// PUT, PATCH or DELETE at all without one, so those are checked only for the body they
// carry, which is what a forged form or untyped Blob would be (decision 1b).
function hasBody(request: Request): boolean {
  if (request.headers.has("transfer-encoding")) return true;
  const length = request.headers.get("content-length");
  return length !== null && length.trim() !== "" && length.trim() !== "0";
}

function base64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

function typeEssence(request: Request): string | null {
  const type = request.headers.get("content-type");
  if (type === null) return null;
  return type.split(";")[0]?.trim().toLowerCase() ?? "";
}

// The session a token is bound to: a digest of a database session's id, or "" for none.
function sessionBinding(session: string | undefined): string {
  if (session === undefined || !SESSION_ID.test(session)) return "";
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(session);
  return base64url(hasher.digest()).slice(0, 22);
}

function bindingOf(token: string): string {
  const dot = token.indexOf(".");
  return dot === -1 ? "" : token.slice(dot + 1);
}

/** The cookie the token lives in for `request`: __Host- in production or over https. */
export function _csrfCookieName(request: Request): string {
  if (
    Object.is(Bun.env.NODE_ENV, "production") ||
    _responseScope()?.cookies?.peer?.protocol === "https"
  )
    return CSRF_COOKIE;
  return new URL(request.url).protocol === "https:" ? CSRF_COOKIE : DEV_CSRF_COOKIE;
}

/**
 * The visitor's CSRF token, for a hidden form field named `CSRF_FIELD`. Sets the
 * `__Host-fast-csrf` cookie the first time (and when the session changed), so call it
 * while the server answers a request: in a loader, and render the value it returns.
 * Calls in one request return one token.
 *
 * ```tsx
 * export function loader() { return { csrf: csrfToken() }; }
 * // <input type="hidden" name={CSRF_FIELD} value={data.csrf} />
 * ```
 */
export function csrfToken(): string {
  const context = serverStorage.getStore();
  if (context === undefined) {
    throw new Error(
      "csrfToken() reads and sets a cookie, so it runs while the server answers a request: " +
        "call it in a loader (or a route handler) and render the value it returns.",
    );
  }
  // A pre-built page is one file served to everyone: a token baked into it would be one
  // visitor's, or nobody's. fast build leaves such a page to the server (PRD-143).
  if (_isPrebuild()) {
    throw Object.assign(
      new Error(
        "csrfToken() belongs to one visitor, so a pre-built page cannot render it. Render the " +
          'page per request (renderMode "ssr"), or put the form in a <Dynamic> hole of a "ppr" page.',
      ),
      { code: "CSRF_PREBUILT" },
    );
  }
  _markCsrfIssued();
  const name = _csrfCookieName(context.request);
  const binding = sessionBinding(context.cookies.get(SESSION_COOKIE));
  const current = context.cookies.get(name);
  if (current !== undefined && TOKEN.test(current) && Object.is(bindingOf(current), binding)) {
    return current;
  }
  const random = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const token = binding === "" ? random : `${random}.${binding}`;
  // __Host- requires Secure and Path=/ with no Domain.
  context.cookies.set(name, token, {
    httpOnly: true,
    secure: Object.is(name, CSRF_COOKIE),
    sameSite: "lax",
    path: "/",
  });
  return token;
}

/**
 * True for a request a cross-site page could send that may change something: a POST, or a
 * PUT, PATCH or DELETE with a body, whose body is form-encoded, multipart, text/plain, or
 * untyped (or absent, for a POST).
 */
export function _needsCsrfCheck(request: Request): boolean {
  if (!UNSAFE_METHODS.has(request.method)) return false;
  if (!Object.is(request.method, "POST") && !hasBody(request)) return false;
  const essence = typeEssence(request);
  return essence === null || CHECKED_TYPES.has(essence);
}

// A text/plain form body is one `name=value` line per field, unescaped.
function textField(text: string): string | undefined {
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith(`${CSRF_FIELD}=`)) return line.slice(CSRF_FIELD.length + 1);
  }
  return undefined;
}

// The form field, read from a copy so the handler can still read the body. Only a form or
// text/plain body is read: an untyped one carries its token in the header.
async function fieldOf(request: Request): Promise<string | undefined> {
  const essence = typeEssence(request);
  if (essence === null || request.body === null) return undefined;
  try {
    if (Object.is(essence, "text/plain")) return textField(await request.clone().text());
    const value = (await request.clone().formData()).get(CSRF_FIELD);
    return typeof value === "string" ? value : undefined;
  } catch {
    return undefined;
  }
}

function sameToken(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

/**
 * Whether a request `_needsCsrfCheck` names carries the visitor's token: the X-Fast-Csrf
 * header or the form field matches the cookie, and the token names the database session
 * the request carries (or none). No cookie, or one of the wrong shape, is refused before
 * the body is read, so a token-less upload is never buffered for the check.
 */
export async function _hasValidCsrfToken(request: Request): Promise<boolean> {
  const cookies = parseCookieHeader(request.headers.get("cookie") ?? "");
  const cookie = cookies[_csrfCookieName(request)];
  if (cookie === undefined || !TOKEN.test(cookie)) return false;
  if (!Object.is(bindingOf(cookie), sessionBinding(cookies[SESSION_COOKIE]))) return false;
  const sent = request.headers.get(CSRF_HEADER) ?? (await fieldOf(request));
  return sent !== undefined && sameToken(sent, cookie);
}

/** The 403 a post without a valid token gets. */
export function _csrfRefusal(): Response {
  return new Response(
    `Forbidden: this request has no valid CSRF token. Render csrfToken() into a hidden ` +
      `input named "${CSRF_FIELD}", or send it in the ${CSRF_HEADER} header.`,
    { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8" } },
  );
}

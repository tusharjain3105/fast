// PRD-78 FR4: CSRF tokens for form posts.
//
// A cross-site page can post a form (form-encoded, multipart or text/plain) with no
// preflight, and the browser attaches the visitor's cookies. Fast puts a random token
// in a __Host- cookie and the same token in the form; a post must carry both, and they
// must match. The attacker's page can neither read the cookie (HttpOnly, and another
// origin) nor set it (__Host- binds it to this host, over https, at Path=/). No secret
// to configure. With @fast/session, the token also names the session it was issued
// for, so one session's token does not pass in another.

import { serverStorage } from "./context";
import { parseCookieHeader } from "./cookie";

/** The form field a post carries its token in. */
export const CSRF_FIELD = "_csrf";

/** The cookie holding the visitor's token. */
export const CSRF_COOKIE = "__Host-fast-csrf";

// @fast/session's cookie, named here because core does not depend on the package.
const SESSION_COOKIE = "fast_session";

// 32 random bytes: 43 base64url characters.
const TOKEN = /^[A-Za-z0-9_-]{43}(?:\.[A-Za-z0-9_-]{22})?$/;

const CHECKED_TYPES = new Set([
  "application/x-www-form-urlencoded",
  "multipart/form-data",
  "text/plain",
]);

function base64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

// The session a token is bound to: a digest of the session cookie, or "" for none.
function sessionBinding(session: string | undefined): string {
  if (session === undefined || session === "") return "";
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(session);
  return base64url(hasher.digest()).slice(0, 22);
}

function bindingOf(token: string): string {
  const dot = token.indexOf(".");
  return dot === -1 ? "" : token.slice(dot + 1);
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
  const binding = sessionBinding(context.cookies.get(SESSION_COOKIE));
  const current = context.cookies.get(CSRF_COOKIE);
  if (current !== undefined && TOKEN.test(current) && Object.is(bindingOf(current), binding)) {
    return current;
  }
  const random = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const token = binding === "" ? random : `${random}.${binding}`;
  // __Host- requires Secure and Path=/ with no Domain, whatever the mode.
  context.cookies.set(CSRF_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
  });
  return token;
}

/** True for a POST a cross-site form could send: form-encoded, multipart or text/plain. */
export function _needsCsrfCheck(request: Request): boolean {
  if (!Object.is(request.method, "POST")) return false;
  const type = request.headers.get("content-type");
  if (type === null) return false;
  return CHECKED_TYPES.has(type.split(";")[0]?.trim().toLowerCase() ?? "");
}

// A text/plain form body is one `name=value` line per field, unescaped.
function textField(text: string): string | undefined {
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith(`${CSRF_FIELD}=`)) return line.slice(CSRF_FIELD.length + 1);
  }
  return undefined;
}

async function fieldOf(request: Request): Promise<string | undefined> {
  const type = request.headers.get("content-type")?.toLowerCase() ?? "";
  try {
    // A copy: the handler reads the body itself.
    if (type.startsWith("text/plain")) return textField(await request.clone().text());
    const value = (await request.clone().formData()).get(CSRF_FIELD);
    return typeof value === "string" ? value : undefined;
  } catch {
    return undefined;
  }
}

// Constant time over the length, so a guess learns nothing from how fast it fails. Not
// node:crypto's timingSafeEqual: a page importing csrfToken() pulls this module into the
// client build, where node modules are stubs.
function sameToken(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

/**
 * Whether a post `_needsCsrfCheck` refuses carries the visitor's token: the field
 * matches the cookie, and the token names the session the request carries (or none).
 */
export async function _hasValidCsrfToken(request: Request): Promise<boolean> {
  const cookies = parseCookieHeader(request.headers.get("cookie") ?? "");
  const cookie = cookies[CSRF_COOKIE];
  if (cookie === undefined || !TOKEN.test(cookie)) return false;
  const field = await fieldOf(request);
  if (field === undefined || !sameToken(field, cookie)) return false;
  return Object.is(bindingOf(cookie), sessionBinding(cookies[SESSION_COOKIE]));
}

/** The 403 a post without a valid token gets. */
export function _csrfRefusal(): Response {
  return new Response(
    `Forbidden: this form post has no valid ${CSRF_FIELD} token. Render csrfToken() into a ` +
      `hidden input named "${CSRF_FIELD}".`,
    { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8" } },
  );
}

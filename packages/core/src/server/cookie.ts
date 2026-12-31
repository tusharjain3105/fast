import { _responseScope, _runInResponseScope } from "./response-scope";

export interface CookieSetOptions {
  maxAge?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: "strict" | "lax" | "none";
  path?: string;
  domain?: string;
}

export interface CookieAPI {
  get(name: string): string | undefined;
  set(name: string, value: string, options?: CookieSetOptions): void;
  delete(name: string): void;
}

interface CookieEntry {
  value: string;
  options: CookieSetOptions;
}

/**
 * PRD-78: Path=/ so a cookie set while answering one URL reaches every page, HttpOnly so
 * a script injected into the page cannot read it, SameSite=Lax so a cross-site form does
 * not carry it, and Secure in production. A cookie the browser's JavaScript must read
 * says `httpOnly: false`.
 */
function defaultOptions(): CookieSetOptions {
  return {
    path: "/",
    httpOnly: true,
    secure:
      Object.is(Bun.env.NODE_ENV, "production") ||
      _responseScope()?.cookies?.peer?.protocol === "https",
    sameSite: "lax",
  };
}

// An option passed as undefined means "not said", so it must not erase a default.
function withDefaults(options: CookieSetOptions | undefined): CookieSetOptions {
  const merged = defaultOptions();
  for (const [key, value] of Object.entries(options ?? {})) {
    if (value !== undefined) Reflect.set(merged, key, value);
  }
  return merged;
}

const SAME_SITE: Record<NonNullable<CookieSetOptions["sameSite"]>, string> = {
  strict: "Strict",
  lax: "Lax",
  none: "None",
};

function serializeCookie(name: string, entry: CookieEntry): string {
  const { options } = entry;
  const parts = [`${name}=${encodeURIComponent(entry.value)}`];
  if (options.maxAge !== undefined) parts.push(`Max-Age=${options.maxAge}`);
  if (options.domain !== undefined) parts.push(`Domain=${options.domain}`);
  if (options.path !== undefined) parts.push(`Path=${options.path}`);
  if (options.httpOnly === true) parts.push("HttpOnly");
  if (options.secure === true) parts.push("Secure");
  if (options.sameSite !== undefined) parts.push(`SameSite=${SAME_SITE[options.sameSite]}`);
  return parts.join("; ");
}

// The writes each in-memory CookieAPI has staged, by cookie name.
const stagedWrites = new WeakMap<CookieAPI, Map<string, CookieEntry>>();

/** The Set-Cookie values for what `set` and `delete` staged on `api`, in write order. */
export function _setCookieHeaders(api: CookieAPI): string[] {
  const writes = stagedWrites.get(api);
  if (writes === undefined) return [];
  return [...writes].map(([name, entry]) => serializeCookie(name, entry));
}

// A malformed escape is any client's to send: kept as written rather than failing the request.
function decoded(value: string): string {
  // With no escape decodeURIComponent returns the value as it is.
  if (!value.includes("%")) return value;
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

// Parse a Cookie request header string into key-value pairs.
// Only splits on the first "=" per pair so base64/JWT values are preserved.
export function parseCookieHeader(header: string): Record<string, string> {
  const result: Record<string, string> = {};
  eachCookie(header, (key, value) => {
    // The first of a name sent twice wins: a browser sends the most specific path first.
    if (!Object.hasOwn(result, key)) result[key] = value;
  });
  return result;
}

function eachCookie(header: string, found: (key: string, value: string) => void): void {
  if (!header) return;
  for (const pair of header.split(";")) {
    const idx = pair.indexOf("=");
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    if (key) found(key, decoded(pair.slice(idx + 1).trim()));
  }
}

// Create a CookieAPI backed by an in-memory store.
// Used for SSR context where cookies come from the incoming request.
export function createCookieAPI(initial?: Record<string, string>): CookieAPI {
  const store = new Map<string, CookieEntry>();
  for (const [key, value] of Object.entries(initial ?? {})) {
    store.set(key, { value, options: {} });
  }
  return cookieAPIOver(store);
}

function cookieAPIOver(store: Map<string, CookieEntry>): CookieAPI {
  // Made on the first write: most requests read their cookies and write none (PRD-153).
  let writes: Map<string, CookieEntry> | undefined;
  function write(name: string, entry: CookieEntry): void {
    store.set(name, entry);
    if (writes === undefined) {
      writes = new Map<string, CookieEntry>();
      stagedWrites.set(api, writes);
    }
    // Re-inserted so the staged order is the order of the latest writes.
    writes.delete(name);
    writes.set(name, entry);
  }

  const api: CookieAPI = {
    get(name: string): string | undefined {
      return store.get(name)?.value;
    },

    set(name: string, value: string, options?: CookieSetOptions): void {
      write(name, { value, options: withDefaults(options) });
    },

    delete(name: string): void {
      // Max-Age=0 signals the browser to expire the cookie immediately.
      // At the default path, or the browser keeps the cookie set there.
      write(name, { value: "", options: { maxAge: 0, path: "/" } });
    },
  };
  return api;
}

// Construct a CookieAPI by parsing a raw Cookie header string.
export function createCookieAPIFromHeader(cookieHeader: string): CookieAPI {
  const store = new Map<string, CookieEntry>();
  eachCookie(cookieHeader, (key, value) => {
    // The first of a name sent twice wins, as parseCookieHeader keeps it. A cookie named
    // __proto__ never lands in parseCookieHeader's record, so it is not read here either.
    if (!store.has(key) && key !== "__proto__") store.set(key, { value, options: {} });
  });
  return cookieAPIOver(store);
}

// Wrap Elysia's native cookie jar in the CookieAPI interface.
// The jar entries are Cookie instances with .value, .remove(), and option properties.
// oxlint-disable-next-line typescript/no-explicit-any -- Elysia Cookie shape varies across versions
export function createElysiaCookieAPI(cookieJar: Record<string, any>): CookieAPI {
  return {
    get(name: string): string | undefined {
      return cookieJar[name]?.value as string | undefined;
    },

    set(name: string, value: string, options?: CookieSetOptions): void {
      const entry = cookieJar[name];
      if (!entry) return;
      entry.value = value;
      const merged = withDefaults(options);
      if (merged.maxAge !== undefined) entry.maxAge = merged.maxAge;
      if (merged.httpOnly !== undefined) entry.httpOnly = merged.httpOnly;
      if (merged.secure !== undefined) entry.secure = merged.secure;
      if (merged.sameSite !== undefined) entry.sameSite = merged.sameSite;
      if (merged.path !== undefined) entry.path = merged.path;
      if (merged.domain !== undefined) entry.domain = merged.domain;
    },

    delete(name: string): void {
      cookieJar[name]?.remove?.();
    },
  };
}

// ---------------------------------------------------------------------------
// PRD-78 FR3b: one jar per answered request, whose writes reach the response
// ---------------------------------------------------------------------------

/** The cookie jar of one request the server is answering. */
export interface ResponseCookies {
  readonly request: Request;
  readonly peer?: { ip: string; protocol: "http" | "https" };
  jar: CookieAPI | undefined;
  /** Set when csrfToken() ran for the request: the response holds the token (PRD-143). */
  csrfIssued?: boolean;
}

// Every context made while answering one request (middleware, page, handler, rpc) shares
// its jar, so a write anywhere in the request is one the server can send.

/** Runs `fn` answering `request`; what its contexts write is in the returned box afterwards. */
export function _runWithResponseCookies<T>(box: ResponseCookies, fn: () => T): T {
  return _runInResponseScope({ cookies: box, inline: _responseScope()?.inline }, fn);
}

/**
 * The CookieAPI for a request context: the answered request's jar when one is open, or a
 * jar of its own (a render or rpc call outside a server, as in a test).
 */
export function _cookiesForRequest(request: Request): CookieAPI {
  const box = _responseScope()?.cookies;
  if (box === undefined) return createCookieAPIFromHeader(request.headers.get("cookie") ?? "");
  box.jar ??= createCookieAPIFromHeader(box.request.headers.get("cookie") ?? "");
  return box.jar;
}

/**
 * Flags the answered request as one whose response carries the CSRF token. `fast start`
 * does not compress such a response: compressing a secret beside reflected input leaks it
 * (BREACH).
 */
export function _markCsrfIssued(): void {
  const box = _responseScope()?.cookies;
  if (box !== undefined) box.csrfIssued = true;
}

/** Whether csrfToken() ran while the server answered this box's request. */
export function _csrfIssued(box: ResponseCookies): boolean {
  return Object.is(box.csrfIssued, true);
}

/** The Set-Cookie values the answered request's contexts staged; empty for none. */
export function _responseSetCookies(box: ResponseCookies): string[] {
  return box.jar === undefined ? [] : _setCookieHeaders(box.jar);
}

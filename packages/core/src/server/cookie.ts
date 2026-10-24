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

// sameSite defaults to "lax" — safest cross-site default per web platform norms.
const DEFAULT_OPTIONS: CookieSetOptions = { sameSite: "lax" };

// A malformed escape is any client's to send: kept as written rather than failing the request.
function decoded(value: string): string {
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
  if (!header) return result;
  for (const pair of header.split(";")) {
    const idx = pair.indexOf("=");
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const value = pair.slice(idx + 1).trim();
    if (key) result[key] = decoded(value);
  }
  return result;
}

// Create a CookieAPI backed by an in-memory store.
// Used for SSR context where cookies come from the incoming request.
export function createCookieAPI(initial?: Record<string, string>): CookieAPI {
  const store = new Map<string, CookieEntry>();

  for (const [key, value] of Object.entries(initial ?? {})) {
    store.set(key, { value, options: {} });
  }

  return {
    get(name: string): string | undefined {
      return store.get(name)?.value;
    },

    set(name: string, value: string, options?: CookieSetOptions): void {
      store.set(name, { value, options: { ...DEFAULT_OPTIONS, ...options } });
    },

    delete(name: string): void {
      // Max-Age=0 signals the browser to expire the cookie immediately.
      store.set(name, { value: "", options: { maxAge: 0 } });
    },
  };
}

// Construct a CookieAPI by parsing a raw Cookie header string.
export function createCookieAPIFromHeader(cookieHeader: string): CookieAPI {
  return createCookieAPI(parseCookieHeader(cookieHeader));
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
      const merged = { ...DEFAULT_OPTIONS, ...options };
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

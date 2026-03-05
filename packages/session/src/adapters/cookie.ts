import { buildCookieString } from "../cookie-attributes";
import { signJwt, verifyJwt } from "../jwt";
import type { ResolvedSessionConfig, SessionInstance } from "../types";

function parseCookie(cookieHeader: string, name: string): string | null {
  const entries = cookieHeader.split(";").map((s) => s.trim());
  for (const entry of entries) {
    const idx = entry.indexOf("=");
    if (idx === -1) continue;
    const key = entry.slice(0, idx).trim();
    if (key === name) return entry.slice(idx + 1).trim();
  }
  return null;
}

export function cookieAdapter<TData extends Record<string, unknown>>(
  config: ResolvedSessionConfig,
): SessionInstance<TData> {
  return {
    config,

    async get(request: Request): Promise<TData | null> {
      const cookieHeader = request.headers.get("Cookie");
      if (!cookieHeader) return null;

      const token = parseCookie(cookieHeader, config.cookieName);
      if (!token) return null;

      const data = await verifyJwt(token, config.secret);
      if (!data) return null;

      return data as TData;
    },

    async set(response: Response, data: TData): Promise<void> {
      const token = await signJwt(data, config.secret, config.maxAge);
      const cookie = buildCookieString(config.cookieName, token, config);
      response.headers.set("Set-Cookie", cookie);
    },

    async destroy(response: Response): Promise<void> {
      // Max-Age=0 tells the browser to immediately expire and delete the cookie
      const cookie = buildCookieString(config.cookieName, "", config, 0);
      response.headers.set("Set-Cookie", cookie);
    },
  };
}

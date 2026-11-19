// PRD-154 FR1: who may talk to `fast studio`. Studio edits the app's files and runs its
// commands, so every HTTP and WebSocket request must carry the per-run token, and must
// name Studio's own loopback host and port, which a DNS-rebound page cannot.

import { randomBytes, timingSafeEqual } from "node:crypto";

export interface StudioGuardOptions {
  token: string;
  port: number;
  /** Hostnames the Host and Origin headers may name, as they appear in a URL. */
  hostnames: readonly string[];
}

export type GuardResult =
  | { ok: true; setCookie?: string; redirect?: string }
  | { ok: false; status: 401 | 403; reason: string };

const LOOPBACK = ["127.0.0.1", "localhost", "[::1]"] as const;

export function newStudioToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Per port, so two Studios on one machine do not overwrite each other's cookie. */
export function studioCookieName(port: number): string {
  return `fast_studio_${port}`;
}

/** Loopback names always; the bind host too when the user chose another with --unsafe-host. */
export function allowedHostnames(bindHost: string): string[] {
  const names: string[] = [...LOOPBACK];
  const bracketed =
    bindHost.includes(":") && !bindHost.startsWith("[") ? `[${bindHost}]` : bindHost;
  if (!names.includes(bracketed)) names.push(bracketed);
  return names;
}

function sameToken(given: string, token: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

function cookieValue(header: string | null, name: string): string | null {
  if (header === null) return null;
  for (const part of header.split(";")) {
    const at = part.indexOf("=");
    if (at === -1) continue;
    if (Object.is(part.slice(0, at).trim(), name)) return part.slice(at + 1).trim();
  }
  return null;
}

function hostAllowed(host: string, options: StudioGuardOptions): boolean {
  const colon = host.lastIndexOf(":");
  if (colon === -1 || host.endsWith("]")) return false;
  const name = host.slice(0, colon).toLowerCase();
  return options.hostnames.includes(name) && Object.is(host.slice(colon + 1), String(options.port));
}

function originAllowed(origin: string, options: StudioGuardOptions): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== "http:") return false;
  return hostAllowed(url.host, options);
}

/**
 * Checks Host and Origin first (403), then the token (401). A valid `?token=` on a GET is
 * traded for an HttpOnly cookie and a redirect that drops it from the address bar.
 */
export function checkStudioRequest(req: Request, options: StudioGuardOptions): GuardResult {
  const host = req.headers.get("host") ?? "";
  if (!hostAllowed(host, options)) {
    return { ok: false, status: 403, reason: "Host header is not this Studio" };
  }
  const origin = req.headers.get("origin");
  if (origin !== null && !originAllowed(origin, options)) {
    return { ok: false, status: 403, reason: "Origin is not this Studio" };
  }

  const name = studioCookieName(options.port);
  const bearer = /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1];
  const headerToken = bearer ?? req.headers.get("x-fast-studio-token");
  const cookieToken = cookieValue(req.headers.get("cookie"), name);
  if (headerToken !== null && sameToken(headerToken, options.token)) return { ok: true };
  if (cookieToken !== null && sameToken(cookieToken, options.token)) return { ok: true };

  const url = new URL(req.url);
  const queryToken = url.searchParams.get("token");
  if (queryToken === null || !sameToken(queryToken, options.token)) {
    return { ok: false, status: 401, reason: "Missing or wrong Studio token" };
  }
  const setCookie = `${name}=${options.token}; HttpOnly; SameSite=Strict; Path=/`;
  const isUpgrade = req.headers.get("upgrade")?.toLowerCase() === "websocket";
  if (req.method !== "GET" || isUpgrade) return { ok: true, setCookie };
  url.searchParams.delete("token");
  // "//evil.com" in a Location header is another site; such a path goes to Studio's root.
  const sameSite = !url.pathname.startsWith("//") && !url.pathname.includes("\\");
  return { ok: true, setCookie, redirect: sameSite ? `${url.pathname}${url.search}` : "/" };
}

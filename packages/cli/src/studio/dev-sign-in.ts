// PRD-154 step 4: "Viewing as" in Studio's app frame. Studio signs the framed app in as one of
// the plan's dev users by posting a one-time ticket to an endpoint the dev server has only while
// `fast studio` supervises it: dev only, behind a key only Studio and its dev server hold, from
// Studio's own origins only. `fast build` and `fast start` never load this module.
//
// The frame is on another loopback host than Studio, so to the browser it is a third-party
// frame: a SameSite=Lax cookie never reaches it. Under Studio, the dev server's cookies are
// therefore partitioned third-party cookies (SameSite=None; Secure; Partitioned), kept in a jar
// of Studio's own that the app opened in a tab of its own never sees.

import { DEV_USER_COOKIE, devUserEmail, readTicket, TICKET_TTL_MS } from "./dev-users";
import { SIGN_IN_PATH } from "./ui/sign-in-path";

export { SIGN_IN_PATH };
const BODY_MAX = 4096;
const NEXT_MAX = 2048;

/** A same-origin path to land on, or "/". */
function safeNext(value: string | null): string {
  if (value === null || value.length > NEXT_MAX) return "/";
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return "/";
  if (/[\u0000-\u001f\u007f]/.test(value)) return "/";
  return value;
}

const FRAMED = "Secure; SameSite=None; Partitioned";

/** A Set-Cookie value made to work in Studio's third-party frame. */
export function framedCookie(value: string): string {
  const kept = value
    .split(";")
    .map((part) => part.trim())
    .filter((part, i) => i === 0 || !/^(samesite|secure|partitioned)(=|$)/i.test(part));
  return `${kept.join("; ")}; ${FRAMED}`;
}

export interface SignInOptions {
  /** null: no sign-in endpoint, only the framed cookies. */
  key: string | null;
  /** Studio's origins: the only pages a sign-in may come from. */
  origins: readonly string[];
  now?: () => number;
}

function refuse(status: number, text: string): Response {
  return new Response(text, { status, headers: { "cache-control": "no-store" } });
}

/** The endpoint, or null for any other path. */
export function createSignInHandler(
  options: SignInOptions,
): (req: Request) => Promise<Response> | null {
  const used = new Map<string, number>();
  const now = options.now ?? Date.now;
  const key = options.key;
  return (req) => {
    if (key === null || !Object.is(new URL(req.url).pathname, SIGN_IN_PATH)) return null;
    return (async (): Promise<Response> => {
      if (req.method !== "POST") return refuse(405, "Method Not Allowed");
      const origin = req.headers.get("origin");
      if (origin === null || !options.origins.includes(origin)) {
        return refuse(403, "Only Fast Studio signs the app in as a dev user.");
      }
      const declared = Number(req.headers.get("content-length") ?? "0");
      if (declared > BODY_MAX) return refuse(413, "Payload Too Large");
      const text = await req.text();
      if (text.length > BODY_MAX) return refuse(413, "Payload Too Large");
      const form = new URLSearchParams(text);
      const ticket = readTicket(key, form.get("ticket") ?? "");
      const at = now();
      if (ticket === null) return refuse(403, "That sign-in ticket is not Studio's.");
      if (ticket.expires < at || ticket.expires > at + TICKET_TTL_MS) {
        return refuse(403, "That sign-in ticket has expired.");
      }
      for (const [nonce, expires] of used) if (expires < at) used.delete(nonce);
      if (used.has(ticket.nonce)) return refuse(403, "That sign-in ticket was used already.");
      used.set(ticket.nonce, ticket.expires);
      const cookie =
        ticket.role === null
          ? `${DEV_USER_COOKIE}=; Path=/; HttpOnly; Max-Age=0`
          : `${DEV_USER_COOKIE}=${encodeURIComponent(devUserEmail(ticket.role))}; Path=/; HttpOnly`;
      return new Response(null, {
        status: 303,
        headers: {
          location: safeNext(form.get("next")),
          "set-cookie": framedCookie(cookie),
          "cache-control": "no-store",
        },
      });
    })();
  };
}

type Fetch = (req: Request, server: never) => unknown;

/**
 * The dev server's fetch under Studio: the sign-in endpoint first, then the app, with every
 * cookie the app sets made to work in Studio's frame.
 */
export function withStudioFrame<T extends { fetch?: unknown }>(
  serveOptions: T,
  options: SignInOptions,
): T {
  const handle = createSignInHandler(options);
  const fetch = serveOptions.fetch as Fetch;
  return {
    ...serveOptions,
    async fetch(req: Request, server: never): Promise<unknown> {
      const signIn = handle(req);
      if (signIn !== null) return signIn;
      const answer = await fetch(req, server);
      if (!(answer instanceof Response)) return answer;
      const cookies = answer.headers.getSetCookie();
      if (cookies.length === 0) return answer;
      const headers = new Headers(answer.headers);
      headers.delete("set-cookie");
      for (const cookie of cookies) headers.append("set-cookie", framedCookie(cookie));
      return new Response(answer.body, {
        status: answer.status,
        statusText: answer.statusText,
        headers,
      });
    },
  };
}

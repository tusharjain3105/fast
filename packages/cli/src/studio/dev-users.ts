// PRD-154 step 4: the plan's dev users, one per role, and the one-time tickets Studio mints to
// sign its app frame in as one of them. The dev server checks a ticket in dev-sign-in.ts.

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { ROLE_NAME } from "./ui/code-names";

export { ROLE_NAME };

/** The dev server's environment variable holding the ticket key. */
export const SIGN_IN_KEY_ENV = "FAST_STUDIO_SIGN_IN_KEY";
/**
 * Set to "1" only in the environment of the `fast dev` Studio starts (the app's and a preview's).
 * A build's dev sign-in (server/sign-in.ts) works only while it is set, read at run time.
 */
export const DEV_SIGN_IN_ENV = "FAST_STUDIO_DEV_SIGN_IN";
/** The cookie the app's sign-in sets and its middleware reads: the signed-in user's email. */
export const DEV_USER_COOKIE = "user";
export const TICKET_TTL_MS = 60_000;

/** The dev user for a role, seeded in the dev database: `buyer@studio.invalid`. */
export function devUserEmail(role: string): string {
  if (!ROLE_NAME.test(role)) throw new Error(`Not a role name: ${JSON.stringify(role)}`);
  return `${role}@studio.invalid`;
}

/** The ticket key, derived from Studio's token so the token itself never reaches the app. */
export function signInKey(studioToken: string): string {
  return createHmac("sha256", studioToken).update("fast studio sign-in").digest("base64url");
}

function sign(key: string, payload: string): string {
  return createHmac("sha256", key).update(payload).digest("base64url");
}

/** A ticket for one sign-in as `role` (null signs out), valid once, for a minute. */
export function mintTicket(key: string, role: string | null, now: number = Date.now()): string {
  if (role !== null) devUserEmail(role);
  const payload = Buffer.from(
    JSON.stringify({ r: role ?? "", e: now + TICKET_TTL_MS, n: randomBytes(12).toString("hex") }),
  ).toString("base64url");
  return `${payload}.${sign(key, payload)}`;
}

export type Ticket = { role: string | null; expires: number; nonce: string };

export function readTicket(key: string, ticket: string): Ticket | null {
  const [payload = "", mac = "", extra] = ticket.split(".");
  if (extra !== undefined || payload === "" || mac === "") return null;
  const expected = Buffer.from(sign(key, payload));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      r?: unknown;
      e?: unknown;
      n?: unknown;
    };
    if (typeof data.r !== "string" || typeof data.e !== "number" || typeof data.n !== "string") {
      return null;
    }
    if (data.r !== "" && !ROLE_NAME.test(data.r)) return null;
    return { role: data.r === "" ? null : data.r, expires: data.e, nonce: data.n };
  } catch {
    return null;
  }
}

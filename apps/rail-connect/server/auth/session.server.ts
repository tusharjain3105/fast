// The signed cookie session. It holds a user id and when it was issued; role and zone are
// read fresh from the user row on every request, so a demotion applies at once.
import { Fast } from "@fast/core";
import { createSession } from "@fast/session";

import { type Account, accountById } from "./accounts.server";
import { resolveSessionSecret } from "./secret";

export interface SessionData {
  userId: number;
  since: number;
  [key: string]: unknown;
}

const cookieSession = createSession<SessionData>({
  adapter: "cookie",
  secret: resolveSessionSecret(process.env),
});

export const SESSION_COOKIE = cookieSession.config.cookieName;

/** The signed-in account for a request, or null; sessions older than a sign-out-everywhere are void. */
export async function accountFromRequest(request: Request): Promise<Account | null> {
  const data = await cookieSession.get(request);
  if (data === null) return null;
  const account = accountById(data.userId);
  if (account === null || data.since < account.sessionsValidAfter) return null;
  return account;
}

/** Signs the account in on the browser that sent the current request (works from a flow step). */
export async function signIn(account: Account): Promise<void> {
  const cookies = Fast.server?.cookies;
  if (cookies === undefined) throw new Error("signIn() runs only while answering a request");
  const carrier = new Response(null);
  await cookieSession.set(carrier, { userId: account.id, since: Date.now() });
  const header = carrier.headers.get("Set-Cookie") ?? "";
  const value = header.slice(header.indexOf("=") + 1).split(";")[0] ?? "";
  const { config } = cookieSession;
  cookies.set(config.cookieName, value, {
    maxAge: config.maxAge,
    secure: config.secure,
    sameSite: config.sameSite,
    httpOnly: true,
    path: "/",
  });
}

export function signOut(): void {
  Fast.server?.cookies.delete(cookieSession.config.cookieName);
}

/** The account root middleware put on the request, or null. */
export function currentUser(): Account | null {
  return (Fast.server?.user as Account | null | undefined) ?? null;
}

/** Test-only: a `Cookie` header value carrying a session for `userId`, as signIn() would set. */
export async function _sessionCookie(userId: number): Promise<string> {
  const carrier = new Response(null);
  await cookieSession.set(carrier, { userId, since: Date.now() });
  return (carrier.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
}

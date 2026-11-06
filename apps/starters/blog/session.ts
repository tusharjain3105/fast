// Cookie session for the blog. Used only by server-side code: route handlers and flows.
import { Fast } from "@fast/core";
import { createSession } from "@fast/session";

import db from "./db";
import { env } from "./env";

export interface SessionData {
  email: string;
  id?: number;
  /** When this session was signed in, epoch ms. */
  since?: number;
  [key: string]: unknown;
}

const DEV_SECRET = "dev-only-blog-session-secret-change-me-please";
const MIN_SECRET_LENGTH = 32;

// Bun loads an empty `SESSION_SECRET=` as "", which `??` would keep, so check it explicitly.
// The dev fallback is public in every scaffold: it must never sign production cookies.
export function resolveSessionSecret(env: Record<string, string | undefined>): string {
  const provided = env.SESSION_SECRET;
  const isSet = provided !== undefined && provided !== "";
  if (env.NODE_ENV !== "production") return isSet ? provided : DEV_SECRET;
  if (!isSet || provided.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `SESSION_SECRET must be set to a random value of at least ${MIN_SECRET_LENGTH} characters in production. ` +
        `Create one in .env with: echo "SESSION_SECRET=$(openssl rand -base64 48)" > .env`,
    );
  }
  return provided;
}

/** The secret this process signs with. NODE_ENV is Fast's own, so it stays on process.env. */
export function sessionSecret(): string {
  return resolveSessionSecret({
    SESSION_SECRET: env.SESSION_SECRET,
    NODE_ENV: process.env.NODE_ENV,
  });
}

const cookieSession = createSession<SessionData>({
  adapter: "cookie",
  secret: sessionSecret(),
});

// A cookie session cannot be deleted on the server, so "sign out everywhere" (the new-device
// email's "No, secure my account") is a time on the account: older sessions stop counting.
async function get(request: Request): Promise<SessionData | null> {
  const data = await cookieSession.get(request);
  if (data === null) return null;
  const account = db._db
    .query("SELECT sessionsValidAfter FROM users WHERE email = ?")
    .get(data.email) as { sessionsValidAfter: number } | null;
  if (account === null) return null;
  if ((data.since ?? 0) < account.sessionsValidAfter) return null;
  return data;
}

export const session = {
  config: cookieSession.config,
  get,
  set: cookieSession.set,
  destroy: cookieSession.destroy,
};

/**
 * Signs the account in on the browser that sent the current request. For flows, which
 * have no Response of their own: the cookie goes out with the event's answer.
 */
export async function signIn(account: { id: number; email: string }): Promise<void> {
  const cookies = Fast.server?.cookies;
  if (cookies === undefined) throw new Error("signIn() runs only while answering a request");
  const carrier = new Response(null);
  await cookieSession.set(carrier, { email: account.email, id: account.id, since: Date.now() });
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

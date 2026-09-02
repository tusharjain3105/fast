import { createSession } from "@fast/session";

export interface SessionData {
  userId: number;
  [key: string]: unknown;
}

const secret = process.env.SESSION_SECRET;
if (secret === undefined && process.env.NODE_ENV === "production") {
  // A predictable secret in production means anyone can forge a session cookie.
  throw new Error("riffline: SESSION_SECRET must be set in production.");
}

export const session = createSession<SessionData>({
  adapter: "cookie",
  secret: secret ?? "riffline-dev-only-secret-do-not-ship-this-value",
});

// Cookie session for the blog. Used only by server-side route.ts handlers.
// The secret is a dev placeholder - set SESSION_SECRET in a real deployment.
import { createSession } from "@fast/session";

export interface SessionData {
  email: string;
  [key: string]: unknown;
}

export const session = createSession<SessionData>({
  adapter: "cookie",
  secret: process.env.SESSION_SECRET ?? "dev-only-blog-session-secret-change-me-please",
});

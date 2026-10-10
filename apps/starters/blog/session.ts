// Cookie session for the blog. Used only by server-side route.ts handlers.
import { createSession } from "@fast/session";

export interface SessionData {
  email: string;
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

export const session = createSession<SessionData>({
  adapter: "cookie",
  secret: resolveSessionSecret(process.env),
});

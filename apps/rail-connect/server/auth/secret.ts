const DEV_SECRET = "dev-only-rail-connect-session-secret-change-me";
const MIN_SECRET_LENGTH = 32;

// Bun loads an empty `SESSION_SECRET=` as "", which `??` would keep, so check it explicitly.
// The dev fallback is public: it must never sign production cookies.
export function resolveSessionSecret(env: Record<string, string | undefined>): string {
  const provided = env.SESSION_SECRET;
  const isSet = provided !== undefined && provided !== "";
  if (env.NODE_ENV !== "production") return isSet ? provided : DEV_SECRET;
  if (!isSet || provided.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `SESSION_SECRET must be at least ${MIN_SECRET_LENGTH} characters in production. ` +
        'Create one with: echo "SESSION_SECRET=$(openssl rand -base64 48)" >> .env',
    );
  }
  return provided;
}

// ---------------------------------------------------------------------------
// Auth Config — Fast/Auth with email/password provider.
//
// Uses the real @fast/auth API: createAuth() with emailPassword() provider.
// Note: The auth system auto-creates its own user/session tables via
// Better Auth — custom user schema fields are a V2 feature.
// ---------------------------------------------------------------------------

import { createAuth, emailPassword } from "@fast/auth";

import { db } from "./db";

export const auth = createAuth({
  providers: [
    emailPassword({
      verification: false,
      resetPassword: false,
    }),
  ],
  db,
  session: {
    adapter: "cookie" as const,
    secret: Bun.env.AUTH_SECRET ?? "aura-home-dev-secret-key-change-in-production-32chars",
  },
});

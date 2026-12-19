import { createAuth, emailPassword } from "@fast/auth";

import db from "../db";

let instance: ReturnType<typeof createAuth> | undefined;

export function getAuth(): ReturnType<typeof createAuth> {
  if (instance) return instance;
  const secret = Bun.env.SESSION_SECRET;
  if (!secret || secret.length < 32)
    throw new Error(
      "Set SESSION_SECRET in .env to a random value of at least 32 characters (openssl rand -base64 48).",
    );
  return (instance = createAuth({
    basePath: "/api/auth",
    db,
    providers: [emailPassword()],
    session: { adapter: "cookie", secret },
  }));
}

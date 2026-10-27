// POST /api/auth/login - verify credentials, start a session.
import { route } from "@fast/core/server";

import db from "../../../../db";
import { SignIn } from "../../../../lib/schemas";
import { session } from "../../../../session";

export const POST = route({ body: SignIn }, async ({ body }) => {
  const user = db._db
    .query("SELECT email, passwordHash FROM users WHERE email = ?")
    .get(body.email) as { email: string; passwordHash: string } | undefined;

  const ok = user ? await Bun.password.verify(body.password, user.passwordHash) : false;
  if (!ok) {
    return new Response(JSON.stringify({ error: "Invalid email or password." }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  // A Response skips any response schema, so this one names its fields by hand.
  const res = new Response(JSON.stringify({ user: { email: body.email } }), {
    headers: { "Content-Type": "application/json" },
  });
  await session.set(res, { email: body.email });
  return res;
});

// POST /api/auth/signup - create a user, hash the password, start a session.
import { route } from "@fast/core/server";

import db from "../../../../db";
import { SignUp } from "../../../../lib/schemas";
import { session } from "../../../../session";

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export const POST = route({ body: SignUp }, async ({ body }) => {
  const existing = db._db.query("SELECT id FROM users WHERE email = ?").get(body.email);
  if (existing) return json({ error: "That email is already registered." }, 409);

  const passwordHash = await Bun.password.hash(body.password);
  db._db.run("INSERT INTO users (email, passwordHash, createdAt) VALUES (?, ?, ?)", [
    body.email,
    passwordHash,
    new Date().toISOString(),
  ]);

  // A Response skips any response schema, so this one names its fields by hand.
  const res = json({ user: { email: body.email } });
  await session.set(res, { email: body.email });
  return res;
});

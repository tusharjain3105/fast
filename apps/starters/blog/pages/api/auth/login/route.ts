// POST /api/auth/login - verify credentials, start a session.
import db from "../../../../db";
import { session } from "../../../../session";

export async function POST({ body }: { body?: { email?: string; password?: string } }) {
  const email = (body?.email ?? "").trim().toLowerCase();
  const password = body?.password ?? "";

  const user = db._db.query("SELECT email, passwordHash FROM users WHERE email = ?").get(email) as
    | { email: string; passwordHash: string }
    | undefined;

  const ok = user ? await Bun.password.verify(password, user.passwordHash) : false;
  if (!ok) {
    return new Response(JSON.stringify({ error: "Invalid email or password." }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const res = new Response(JSON.stringify({ user: { email } }), {
    headers: { "Content-Type": "application/json" },
  });
  await session.set(res, { email });
  return res;
}

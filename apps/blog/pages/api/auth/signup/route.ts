// POST /api/auth/signup — create a user, hash the password, start a session.
import db from "../../../../db";
import { session } from "../../../../session";

function json(data: unknown, status = 200, extra?: Response): Response {
  const res = new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
  if (extra) for (const [k, v] of extra.headers) res.headers.set(k, v);
  return res;
}

export async function POST({ body }: { body?: { email?: string; password?: string } }) {
  const email = (body?.email ?? "").trim().toLowerCase();
  const password = body?.password ?? "";
  if (!email || password.length < 6) {
    return json({ error: "Email and a password of 6+ characters are required." }, 400);
  }

  const existing = db._db.query("SELECT id FROM users WHERE email = ?").get(email);
  if (existing) return json({ error: "That email is already registered." }, 409);

  const passwordHash = await Bun.password.hash(password);
  db._db.run("INSERT INTO users (email, passwordHash, createdAt) VALUES (?, ?, ?)", [
    email,
    passwordHash,
    new Date().toISOString(),
  ]);

  // Set the session cookie on the response.
  const res = json({ user: { email } });
  await session.set(res, { email });
  return res;
}

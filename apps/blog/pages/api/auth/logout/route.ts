// POST /api/auth/logout — clear the session cookie.
import { session } from "../../../../session";

export async function POST() {
  const res = new Response(JSON.stringify({ ok: true }), {
    headers: { "Content-Type": "application/json" },
  });
  await session.destroy(res);
  return res;
}

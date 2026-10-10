// GET /api/auth/me — the current session user, or null.
import { session } from "../../../../session";

export async function GET({ request }: { request: Request }) {
  const data = await session.get(request);
  return { user: data ? { email: data.email } : null };
}

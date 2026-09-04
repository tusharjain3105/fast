import { json } from "../../../../lib/http";
import { session } from "../../../../lib/session";

export async function POST({ request }: { request: Request }) {
  const response = json({ ok: true });
  await session.destroy(response, request);
  return response;
}

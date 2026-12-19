import { getAuth } from "../../../../lib/auth.server";

export function POST({ request }: { request: Request }) {
  return getAuth().handler(request);
}

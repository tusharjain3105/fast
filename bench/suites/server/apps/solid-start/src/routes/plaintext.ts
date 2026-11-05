import { PLAINTEXT } from "../../../shared/page.ts";

export function GET(): Response {
  return new Response(PLAINTEXT);
}

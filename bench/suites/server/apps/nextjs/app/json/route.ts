import { JSON_BODY } from "../../../shared/page.ts";

export function GET(): Response {
  return Response.json(JSON_BODY);
}

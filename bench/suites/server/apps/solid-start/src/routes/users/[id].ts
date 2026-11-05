import type { APIEvent } from "@solidjs/start/server";

import { userBody } from "../../../../shared/page.ts";

export function GET(event: APIEvent): Response {
  return Response.json(userBody(event.params.id ?? ""));
}

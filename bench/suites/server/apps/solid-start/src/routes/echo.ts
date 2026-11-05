import type { APIEvent } from "@solidjs/start/server";

export async function POST(event: APIEvent): Promise<Response> {
  return Response.json(await event.request.json());
}

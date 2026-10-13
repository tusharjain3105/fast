import type { Ctx } from "@fast/core";

export function GET(): Response {
  return Response.json({ items: [1, 2] }, { headers: { "x-total": "2" } });
}

export function POST({ body }: Ctx): { got: unknown } {
  return { got: body };
}

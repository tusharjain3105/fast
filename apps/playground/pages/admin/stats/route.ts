import { Fast } from "@fast/core/server";

// The session here is the one pages/admin/_middleware.ts assigned: the chain
// and the handler share one request context.
export async function POST(): Promise<Response> {
  return Response.json({ session: Fast.server?.session ?? null });
}

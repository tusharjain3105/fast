import { routes } from "@fast/core";

import { getAuth } from "../lib/auth.server";

export async function POST({ request }: { request: Request }): Promise<Response> {
  const headers = new Headers(request.headers);
  headers.set("content-type", "application/json");
  headers.delete("content-length");
  const result = await getAuth().handler(
    new Request(new URL("/api/auth/sign-out", request.url), {
      method: "POST",
      headers,
      body: "{}",
    }),
  );
  if (!result.ok) return result;
  const redirect = new Headers({ Location: routes.index });
  for (const cookie of result.headers.getSetCookie()) redirect.append("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers: redirect });
}

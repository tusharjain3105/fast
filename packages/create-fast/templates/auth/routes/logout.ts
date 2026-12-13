import { routes } from "@fast/core";

import { getAuth } from "../lib/auth.server";

export async function POST({ request }: { request: Request }): Promise<Response> {
  const headers = new Headers(request.headers);
  headers.set("content-type", "application/json");
  headers.delete("content-length");
  const auth = getAuth();
  const result = await auth.handler(
    new Request(new URL("/api/auth/sign-out", request.url), {
      method: "POST",
      headers,
      body: "{}",
    }),
  );
  if (!result.ok) return result;
  // Better Auth may clear browser cookies even when the store could not revoke the session.
  // Keep the original cookie for a retry until the store confirms sign-out.
  if (await auth.getSession(request))
    return new Response("Sign-out could not be completed. Please retry.", { status: 503 });
  const redirect = new Headers({ Location: routes.index });
  for (const cookie of result.headers.getSetCookie()) redirect.append("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers: redirect });
}

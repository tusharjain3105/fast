// PRD-82: a route that answers only with a `user` cookie, so Studio's "Call as"
// can be checked: Anonymous gets 401, a profile with the cookie gets 200.
export function GET({ request }: { request: Request }) {
  const user = /(?:^|;\s*)user=([^;]+)/.exec(request.headers.get("cookie") ?? "")?.[1];
  if (user === undefined) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }
  return { user: decodeURIComponent(user) };
}

// POST /logout clears the demo cookie and sends the browser home.
export function POST(): Response {
  return new Response(null, {
    status: 303,
    headers: { Location: "/", "Set-Cookie": "user=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0" },
  });
}

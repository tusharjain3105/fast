// A server that gets one route wrong: /json says "Hello, Fast!". Conformance must catch it.
import { JSON_BODY, PLAINTEXT, userBody } from "../../apps/shared/page";

Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  async fetch(request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/plaintext") return new Response(PLAINTEXT);
    if (pathname === "/json") return Response.json({ ...JSON_BODY, message: "Hello, Fast!" });
    if (pathname.startsWith("/users/")) return Response.json(userBody(pathname.slice(7)));
    if (pathname === "/echo") return Response.json(await request.json());
    return new Response("not found", { status: 404 });
  },
});

// A plain Bun.serve that passes conformance, for suite tests that should not build the real apps.
import {
  expectedSsrBody,
  JSON_BODY,
  PLAINTEXT,
  PUBLIC_DIR,
  STATIC_IMAGE_PATH,
  STATIC_TEXT_PATH,
  userBody,
} from "../../apps/shared/page";

Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  async fetch(request): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === "/plaintext") return new Response(PLAINTEXT);
    if (pathname === "/json") return Response.json(JSON_BODY);
    if (pathname.startsWith("/users/")) return Response.json(userBody(pathname.slice(7)));
    if (pathname === "/echo") return Response.json(await request.json());
    if (pathname === "/ssr") {
      return new Response(expectedSsrBody(), { headers: { "content-type": "text/html" } });
    }
    if (pathname === STATIC_TEXT_PATH || pathname === STATIC_IMAGE_PATH) {
      return new Response(Bun.file(`${PUBLIC_DIR}${pathname.slice(1)}`));
    }
    return new Response("not found", { status: 404 });
  },
});

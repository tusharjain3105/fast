import { type Middleware, redirectResponse } from "@fast/core/server";

// The console is for operators and admins; each console server function checks again.
const middleware: Middleware = async (ctx, next) => {
  const user = ctx.user as { role?: string } | null | undefined;
  if (user === null || user === undefined) {
    const url = new URL(ctx.request.url);
    return redirectResponse(`/login?next=${encodeURIComponent(url.pathname + url.search)}`);
  }
  if (user.role !== "operator" && user.role !== "admin") {
    return new Response("The operations console is for railway staff.", {
      status: 403,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  const response = await next();
  response.headers.set("Cache-Control", "private, no-store");
  return response;
};

export default middleware;

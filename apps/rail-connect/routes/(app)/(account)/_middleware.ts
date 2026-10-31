import { type Middleware, redirectResponse } from "@fast/core/server";

// Account pages are per user: signed-out visitors sign in first and come back.
const middleware: Middleware = async (ctx, next) => {
  if (ctx.user === null || ctx.user === undefined) {
    const url = new URL(ctx.request.url);
    return redirectResponse(`/login?next=${encodeURIComponent(url.pathname + url.search)}`);
  }
  const response = await next();
  response.headers.set("Cache-Control", "private, no-store");
  return response;
};

export default middleware;

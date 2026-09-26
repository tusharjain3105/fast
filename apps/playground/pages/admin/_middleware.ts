import { type Middleware, redirectResponse } from "@fast/core/server";

// Covers /admin and everything beneath it: the page, the route handler, and a
// 404 under the prefix. A real app would read a signed session; a plain cookie
// keeps the demo self-contained.
const middleware: Middleware = async (ctx, next) => {
  const user = ctx.cookies.get("user");
  if (user === undefined) return redirectResponse("/about");
  // Visible to the page render and the route handler through Fast.server.
  ctx.session = { user };
  const response = await next();
  response.headers.set("Cache-Control", "private, no-store");
  return response;
};

export default middleware;

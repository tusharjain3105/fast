import { routes } from "@fast/core";
import { type Middleware, redirectResponse } from "@fast/core/server";

// Runs on the server for every request under /admin: the page, any route or
// rpc() call beneath it, and a 404 here too. A client-side navigation to /admin
// always reaches the server, so this cannot be skipped from the browser.
//
// A plain cookie keeps the demo self-contained. A real app should use
// @fast/session, which signs the cookie so it cannot be forged.
const middleware: Middleware = async (ctx, next) => {
  const user = ctx.cookies.get("user");
  if (user === undefined) return redirectResponse(routes.login);
  // Route handlers and rpc functions beneath read this through Fast.server.
  ctx.session = { user };
  const response = await next();
  response.headers.set("Cache-Control", "private, no-store");
  return response;
};

export default middleware;

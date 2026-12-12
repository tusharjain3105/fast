import { routes } from "@fast/core";
import { type Middleware, redirectResponse } from "@fast/core/server";

import { getAuth } from "../../lib/auth.server";

const middleware: Middleware = async (ctx, next) => {
  const account = await getAuth().getSession(ctx.request);
  if (!account) return redirectResponse(routes.login);
  ctx.user = account.user;
  ctx.session = account.session;
  const response = await next();
  response.headers.set("Cache-Control", "private, no-store");
  return response;
};

export default middleware;

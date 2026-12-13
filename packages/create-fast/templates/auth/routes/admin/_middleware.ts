import { routes } from "@fast/core";
import { type Middleware, redirectResponse } from "@fast/core/server";

import { getAuth } from "../../lib/auth.server";

const middleware: Middleware = async (ctx, next) => {
  const { response: account, headers } = await getAuth().getSessionWithHeaders(ctx.request);
  let response: Response;
  if (account) {
    ctx.user = account.user;
    ctx.session = account.session;
    response = await next();
  } else {
    response = redirectResponse(routes.login);
  }
  for (const cookie of headers.getSetCookie()) response.headers.append("Set-Cookie", cookie);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
};

export default middleware;

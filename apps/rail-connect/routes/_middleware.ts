import type { Middleware } from "@fast/core/server";

import { accountFromRequest, SESSION_COOKIE } from "../server/auth/session.server";

// Puts the signed-in account on Fast.server for every page, handler, rpc() and flow event.
// Requests without the session cookie are not read further, so anonymous visitors keep
// getting cached pages.
const middleware: Middleware = async (ctx, next) => {
  const cookie = ctx.request.headers.get("cookie") ?? "";
  if (cookie.includes(`${SESSION_COOKIE}=`)) {
    const account = await accountFromRequest(ctx.request);
    if (account !== null) {
      ctx.session = { userId: account.id };
      ctx.user = account;
    }
  }
  return next();
};

export default middleware;

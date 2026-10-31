import type { Middleware } from "@fast/core/server";

import { startClock } from "../flows/clock.flow";
import { accountFromRequest, SESSION_COOKIE } from "../server/auth/session.server";

// Fast has no "on server start" hook, so the first request starts the clock flow; starting
// startClock() does nothing while a clock run is live, so a restart adds no second chain.
let clockStarted = false;

// Puts the signed-in account on Fast.server for every page, handler, rpc() and flow event.
// Requests without the session cookie are not read further, so anonymous visitors keep
// getting cached pages.
const middleware: Middleware = async (ctx, next) => {
  if (!clockStarted) {
    clockStarted = true;
    startClock().catch((error: unknown) => {
      // Try again on the next request rather than run without a clock until a restart.
      clockStarted = false;
      console.error("[clock] could not start", error);
    });
  }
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

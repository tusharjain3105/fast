import type { Middleware } from "@fast/core/server";

import db from "../db";
import { schemaProblem } from "../db/schema-check";
import { startClock } from "../flows/clock.flow";
import { accountFromRequest, SESSION_COOKIE } from "../server/auth/session.server";
import { deployProblem } from "../server/limits.server";

// Fast has no "on server start" hook, so the first request starts the clock flow; starting
// startClock() does nothing while a clock run is live, so a restart adds no second chain.
let clockStarted = false;

// The same missing hook: a deploy that cannot serve (no RAIL_TRUSTED_PROXY_HOPS in production, or
// a database missing its schema or behind this build) is found on the first request, and every
// request is refused with the reason rather than each page failing in its own way.
let schema: string | null | undefined;

// Puts the signed-in account on Fast.server for every page, handler, rpc() and flow event.
// Requests without the session cookie are not read further, so anonymous visitors keep
// getting cached pages.
const middleware: Middleware = async (ctx, next) => {
  if (schema === undefined) {
    schema = deployProblem() ?? schemaProblem(db._db, db._config.url);
    if (schema !== null) console.error(`[db] ${schema}`);
  }
  if (schema !== null) return new Response(schema, { status: 503 });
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

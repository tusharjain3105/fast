import { compose, cors, type Middleware } from "@fast/core/server";

import { overLimit } from "../../../server/limits.server";

// Payment providers retry webhooks on their own schedule; refusing one would only delay money.
const limit: Middleware = async (ctx, next) => {
  if (new URL(ctx.request.url).pathname.startsWith("/api/v1/webhooks/")) return next();
  return overLimit("publicApi", ctx.request) ?? next();
};

// The public read API: any origin may read it, nobody may send credentials to it.
export default compose(cors({ origin: "*", methods: ["GET"] }), limit);

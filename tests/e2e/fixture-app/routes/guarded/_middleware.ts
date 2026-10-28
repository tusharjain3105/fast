import type { Middleware } from "@fast/core/server";

// Refuses everything under /guarded unless ?pass=1, sockets included.
const middleware: Middleware = async (ctx, next) => {
  if (ctx.url.searchParams.get("pass") !== "1") return new Response("Forbidden", { status: 403 });
  return next();
};

export default middleware;

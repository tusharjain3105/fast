// The session comes from a `user` cookie; a `blocked` cookie is refused outright.
import type { Middleware } from "@fast/core/server";

const middleware: Middleware = async (ctx, next) => {
  if (ctx.cookies.get("blocked") !== undefined) {
    return Response.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  const user = ctx.cookies.get("user");
  if (user !== undefined) ctx.session = { user };
  return next();
};

export default middleware;

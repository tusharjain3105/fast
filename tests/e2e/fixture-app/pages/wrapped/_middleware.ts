import type { Middleware } from "@fast/core/server";

// Wraps whatever comes back from next() to add a header, as a logging or CORS
// middleware does. The socket under it must still open.
const middleware: Middleware = async (_ctx, next) => {
  const res = await next();
  const wrapped = new Response(res.body, res);
  wrapped.headers.set("X-Wrapped", "1");
  return wrapped;
};

export default middleware;

// PRD-63: a middleware Studio's Playground can prove it ran. Scoped to /traced:
// a root one would make every covered path reach the server on client navigation.
import type { Middleware } from "@fast/core/server";

const middleware: Middleware = async (_ctx, next) => {
  const response = await next();
  response.headers.set("X-Fixture-Middleware", "1");
  return response;
};

export default middleware;

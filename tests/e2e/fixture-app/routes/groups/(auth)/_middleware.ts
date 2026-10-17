import type { Middleware } from "@fast/core/server";

// PRD-115: a group's middleware covers the group's pages, not /groups as a whole.
const middleware: Middleware = async (_ctx, next) => {
  const res = await next();
  const marked = new Response(res.body, res);
  marked.headers.set("X-Group", "auth");
  return marked;
};

export default middleware;

import { type Ctx, error } from "@fast/core";

// PRD-74 FR7: a method handler answers with the status of a thrown error(status).
export function GET({ query, url }: Ctx): { path: string; tab: string } {
  if (query.kind === "missing") throw error(404, "No such answer");
  if (query.kind === "forbidden") throw error(403);
  return { path: url.pathname, tab: url.searchParams.get("tab") ?? "" };
}

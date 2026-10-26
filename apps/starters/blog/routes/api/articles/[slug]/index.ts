// /api/articles/:slug - a single article plus its comments. Drafts are 404 except to their author.
import { route } from "@fast/core/server";

import { findArticleWithComments } from "../../../../lib/articles.server";
import { SlugParams } from "../../../../lib/schemas";
import { session } from "../../../../session";

export const GET = route({ params: SlugParams }, async ({ params, request }) => {
  const viewer = (await session.get(request))?.email ?? null;
  const found = findArticleWithComments(params.slug, viewer);
  if (found.article === null) {
    return new Response(JSON.stringify({ error: "not found" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }
  return found;
});

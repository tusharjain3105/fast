// POST /api/articles/:slug/like - increment the like counter. Drafts are 404 except to their author.
import { route } from "@fast/core/server";

import db from "../../../../../db";
import { findVisibleArticle } from "../../../../../lib/articles.server";
import { SlugParams } from "../../../../../lib/schemas";
import { session } from "../../../../../session";

export const POST = route({ params: SlugParams }, async ({ params, request }) => {
  const viewer = (await session.get(request))?.email ?? null;
  const article = findVisibleArticle(params.slug, viewer);
  if (article === null) {
    return new Response(JSON.stringify({ error: "not found" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }
  // An increment in SQL, so two likes at once both count.
  db.sql`UPDATE articles SET likes = likes + 1 WHERE id = ${article.id}`;
  return { likes: article.likes + 1 };
});

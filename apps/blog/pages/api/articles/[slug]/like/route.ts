// POST /api/articles/:slug/like - increment the like counter.
// Drafts are 404 except to their author.
import db from "../../../../../db";
import { findVisibleArticle } from "../../../../../lib/articles.server";
import { session } from "../../../../../session";

export async function POST({ params, request }: { params: { slug: string }; request: Request }) {
  const viewer = (await session.get(request))?.email ?? null;
  const article = findVisibleArticle(params.slug, viewer);
  if (article === null) {
    return new Response(JSON.stringify({ error: "not found" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }
  db._db.run("UPDATE articles SET likes = likes + 1 WHERE id = ?", [article.id]);
  return { likes: article.likes + 1 };
}

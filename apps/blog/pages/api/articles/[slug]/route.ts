// /api/articles/:slug — a single article plus its comments.
import db from "../../../../db";

export function GET({ params }: { params: { slug: string } }) {
  const article = db._db.query("SELECT * FROM articles WHERE slug = ?").get(params.slug) as
    | { id: number }
    | undefined;
  if (!article) {
    return new Response(JSON.stringify({ error: "not found" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }
  const comments = db._db
    .query(
      "SELECT id, author, body, createdAt FROM comments WHERE articleId = ? ORDER BY createdAt ASC",
    )
    .all(article.id);
  return { article, comments };
}

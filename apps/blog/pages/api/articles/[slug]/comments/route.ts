// POST /api/articles/:slug/comments — add a comment to an article.
import db from "../../../../../db";

interface CommentBody {
  author?: string;
  body?: string;
}

export function POST({ params, body }: { params: { slug: string }; body?: CommentBody }) {
  const article = db._db.query("SELECT id FROM articles WHERE slug = ?").get(params.slug) as
    | { id: number }
    | undefined;
  if (!article) {
    return new Response(JSON.stringify({ error: "not found" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }
  const author = (body?.author ?? "").trim() || "Anonymous";
  const text = (body?.body ?? "").trim();
  if (!text) {
    return new Response(JSON.stringify({ error: "comment body required" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }
  const createdAt = new Date().toISOString();
  const res = db._db.run(
    "INSERT INTO comments (articleId, author, body, createdAt) VALUES (?, ?, ?, ?)",
    [article.id, author, text, createdAt],
  );
  return { comment: { id: Number(res.lastInsertRowid), author, body: text, createdAt } };
}

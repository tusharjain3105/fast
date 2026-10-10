// POST /api/articles/:slug/comments - add a comment. Drafts are 404 except to their author.
import db from "../../../../../db";
import { findVisibleArticle } from "../../../../../lib/articles.server";
import { session } from "../../../../../session";

interface CommentBody {
  author?: string;
  body?: string;
}

export async function POST({
  params,
  body,
  request,
}: {
  params: { slug: string };
  body?: CommentBody;
  request: Request;
}) {
  const viewer = (await session.get(request))?.email ?? null;
  const article = findVisibleArticle(params.slug, viewer);
  if (article === null) {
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

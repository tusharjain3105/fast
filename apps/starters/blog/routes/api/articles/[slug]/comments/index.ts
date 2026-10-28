// POST /api/articles/:slug/comments - add a comment. Drafts are 404 except to their author.
import { route } from "@fast/core/server";
import { z } from "zod";

import db from "../../../../../db";
import { findVisibleArticle } from "../../../../../lib/articles.server";
import { SlugParams } from "../../../../../lib/schemas";
import { session } from "../../../../../session";

const NewComment = z.object({
  // Left empty, the comment is anonymous.
  author: z.string().trim().max(80).optional(),
  body: z.string().trim().min(1, "A comment needs some text.").max(5_000),
});

export const POST = route(
  { params: SlugParams, body: NewComment },
  async ({ params, body, request }) => {
    const viewer = (await session.get(request))?.email ?? null;
    const article = findVisibleArticle(params.slug, viewer);
    if (article === null) {
      return new Response(JSON.stringify({ error: "not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }
    const author = body.author || "Anonymous";
    const text = body.body;
    const createdAt = new Date().toISOString();
    const res = db._db.run(
      "INSERT INTO comments (articleId, author, body, createdAt) VALUES (?, ?, ?, ?)",
      [article.id, author, text, createdAt],
    );
    return { comment: { id: Number(res.lastInsertRowid), author, body: text, createdAt } };
  },
);

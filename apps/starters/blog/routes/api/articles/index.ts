// /api/articles - list (GET ?status=) and create (POST). Reads the DB server-side.
import { route } from "@fast/core/server";
import { z } from "zod";

import db from "../../../db";
import { insertArticle } from "../../../lib/articles.server";
import { ArticleStatus, CreateArticle } from "../../../lib/schemas";
import { session } from "../../../session";

const Status = ArticleStatus;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export const GET = route(
  { query: z.object({ status: Status.default("published") }) },
  async ({ request, query }) => {
    const wantsDrafts = query.status === "draft";

    // Published articles are public. Drafts are not: they are unfinished writing,
    // and the row carries the author's email. This endpoint used to serve every
    // author's drafts to anyone who asked, because only POST checked the session.
    if (!wantsDrafts) {
      const articles = db._db
        .query(
          "SELECT id, slug, title, body, status, author, likes, createdAt FROM articles WHERE status = 'published' ORDER BY createdAt DESC",
        )
        .all();
      return { articles };
    }

    const user = await session.get(request);
    if (!user) return json({ error: "You must be signed in to view drafts." }, 401);

    // Scoped to the caller: signing in must not reveal other people's drafts.
    const articles = db._db
      .query(
        "SELECT id, slug, title, body, status, author, likes, createdAt FROM articles WHERE status = 'draft' AND author = ? ORDER BY createdAt DESC",
      )
      .all(user.email);
    return { articles };
  },
);

export const POST = route({ body: CreateArticle }, async ({ request, body }) => {
  const user = await session.get(request);
  if (!user) return json({ error: "You must be signed in to publish." }, 401);
  return { ok: true, ...(await insertArticle(user, body)) };
});

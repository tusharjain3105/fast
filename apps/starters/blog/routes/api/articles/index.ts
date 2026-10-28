// /api/articles - list (GET ?status=) and create (POST). Reads the DB server-side.
import { route } from "@fast/core/server";
import { z } from "zod";

import db from "../../../db";
import { onboarding } from "../../../flows/onboarding.flow";
import { userIdFor } from "../../../lib/accounts.server";
import { session } from "../../../session";

const Status = z.enum(["published", "draft"]);

// The author comes from the session, never the body, so the schema does not declare one.
const CreateArticle = z.object({
  title: z.string().trim().min(1, "A title is required.").max(200),
  body: z.string().trim().min(1, "A body is required.").max(100_000),
  status: Status.default("draft"),
});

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

  const { title, body: content, status } = body;
  const author = user.email;
  const base =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 50) || "post";
  const slug = `${base}-${Date.now().toString(36)}`;

  db._db.run(
    "INSERT INTO articles (slug, title, body, status, author, likes, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [slug, title, content, status, author, 0, new Date().toISOString()],
  );
  // A first article ends onboarding: its nudge and follow-up emails are cancelled.
  const userId = user.id ?? userIdFor(user.email);
  if (status === "published" && userId !== null) {
    const ref = { user: String(userId) };
    // send() to a key with no run would start one; only a live run is told.
    if ((await onboarding.get(ref)) !== null) await onboarding.send(ref, "finished");
  }
  return { ok: true, slug, status };
});

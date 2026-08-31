// /api/articles — list (GET ?status=) and create (POST). Reads the DB server-side.
import db from "../../../db";
import { session } from "../../../session";

interface CreateBody {
  title?: string;
  body?: string;
  status?: string;
  author?: string;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export async function GET({ request, query }: { request: Request; query: Record<string, string> }) {
  const wantsDrafts = query?.status === "draft";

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
}

export async function POST({ request, body }: { request: Request; body?: CreateBody }) {
  const user = await session.get(request);
  if (!user) return json({ error: "You must be signed in to publish." }, 401);

  const title = (body?.title ?? "").trim();
  const content = (body?.body ?? "").trim();
  if (!title || !content) return json({ error: "title and body are required" }, 400);

  const status = body?.status === "published" ? "published" : "draft";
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
  return { ok: true, slug, status };
}

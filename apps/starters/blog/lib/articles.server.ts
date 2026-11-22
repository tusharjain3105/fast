// Server-only article reads.
//
// Pages reach these from their loaders, which the client build strips, and
// any import that survives resolves to the `.server` stub. Keeping the queries
// here is what keeps the SQL, and the schema it discloses, out of the browser
// bundle.
import { error, Fast, type RowOf, rpc } from "@fast/core/server";
import { z } from "zod";

import db from "../db";
import { onboarding } from "../flows/onboarding.flow";
import { session, type SessionData } from "../session";
import { userIdFor } from "./accounts.server";
import { CreateArticle } from "./schemas";

// Row types come from the schema in db/index.ts.
export type Article = RowOf<typeof db.articles>;
export type Comment = RowOf<typeof db.comments>;

export function listArticles(status: "published" | "draft"): Article[] {
  return db.articles.find({ status }, { orderBy: { createdAt: "desc" } });
}

/**
 * An article the viewer may see: any published one, or a draft they wrote. Drafts
 * are a 404 for everyone else, so a slug alone never reveals unpublished writing.
 * Pages render without the session and pass `null`, which limits them to published.
 */
export function findVisibleArticle(slug: string, viewer: string | null): Article | null {
  const article = db.articles.findOne({ slug });
  if (article === null) return null;
  if (article.status === "published" || article.author === viewer) return article;
  return null;
}

export function findArticleWithComments(
  slug: string,
  viewer: string | null,
): {
  article: Article | null;
  comments: Comment[];
} {
  const article = findVisibleArticle(slug, viewer);
  if (article === null) return { article: null, comments: [] };
  const comments = db.comments.find({ articleId: article.id }, { orderBy: { createdAt: "asc" } });
  return { article, comments };
}

/** The article as this request's viewer may see it: an author sees their own draft. */
export async function articleForRequest(
  slug: string,
  request: Request,
): Promise<{ article: Article | null; comments: Comment[] }> {
  const viewer = (await session.get(request))?.email ?? null;
  return findArticleWithComments(slug, viewer);
}

/** The signed-in author's drafts; nobody's when signed out. */
export async function draftsForRequest(request: Request): Promise<Article[]> {
  const user = await session.get(request);
  if (!user) return [];
  return db.articles.find(
    { status: "draft", author: user.email },
    { orderBy: { createdAt: "desc" } },
  );
}

/** Stores a new article by `user` under a fresh slug. */
export async function insertArticle(
  user: SessionData,
  input: z.output<typeof CreateArticle>,
): Promise<{ slug: string; status: "published" | "draft" }> {
  const { title, body: content, status } = input;
  const base =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 50) || "post";
  const slug = `${base}-${Date.now().toString(36)}`;

  db.articles.insert({
    slug,
    title,
    body: content,
    status,
    author: user.email,
    likes: 0,
    createdAt: new Date(),
  });
  // A first article ends onboarding: its nudge and follow-up emails are cancelled.
  const userId = user.id ?? userIdFor(user.email);
  if (status === "published" && userId !== null) {
    const ref = { user: String(userId) };
    // send() to a key with no run would start one; only a live run is told.
    if ((await onboarding.get(ref)) !== null) await onboarding.send(ref, "finished");
  }
  return { slug, status };
}

/**
 * The new-article form's action: called over RPC with JavaScript, and by the server for
 * a post without it. The author is whoever is signed in on this request.
 */
export const createArticle = rpc(z.tuple([CreateArticle]), async (input) => {
  const request = Fast.server?.request;
  const user = request === undefined ? null : await session.get(request);
  if (!user) throw error(401, "You must be signed in to publish.");
  return insertArticle(user, input);
});

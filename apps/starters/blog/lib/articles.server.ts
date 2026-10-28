// Server-only article reads.
//
// Pages reach these from their loaders, which the client build strips, and
// any import that survives resolves to the `.server` stub. Keeping the queries
// here is what keeps the SQL, and the schema it discloses, out of the browser
// bundle.
import db from "../db";
import { session } from "../session";

export interface Article {
  id: number;
  slug: string;
  title: string;
  body: string;
  status: string;
  author: string;
  likes: number;
  createdAt: string;
}

export interface Comment {
  id: number;
  author: string;
  body: string;
  createdAt: string;
}

const COLUMNS = "id, slug, title, body, status, author, likes, createdAt";

export function listArticles(status: "published" | "draft"): Article[] {
  return db._db
    .query(`SELECT ${COLUMNS} FROM articles WHERE status = ? ORDER BY createdAt DESC`)
    .all(status) as Article[];
}

/**
 * An article the viewer may see: any published one, or a draft they wrote. Drafts
 * are a 404 for everyone else, so a slug alone never reveals unpublished writing.
 * Pages render without the session and pass `null`, which limits them to published.
 */
export function findVisibleArticle(slug: string, viewer: string | null): Article | null {
  const article = db._db
    .query(`SELECT ${COLUMNS} FROM articles WHERE slug = ?`)
    .get(slug) as Article | null;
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
  const comments = db._db
    .query(
      "SELECT id, author, body, createdAt FROM comments WHERE articleId = ? ORDER BY createdAt ASC",
    )
    .all(article.id) as Comment[];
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
  return db._db
    .query(
      `SELECT ${COLUMNS} FROM articles WHERE status = 'draft' AND author = ? ORDER BY createdAt DESC`,
    )
    .all(user.email) as Article[];
}

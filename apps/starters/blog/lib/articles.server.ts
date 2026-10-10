// Server-only article reads.
//
// The pages that need these run on both sides, so they are client modules and
// cannot carry the marker themselves. Keeping the queries here and reaching
// them through a dynamic import is what keeps the SQL, and the schema it
// discloses, out of the browser bundle.
import db from "../db";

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

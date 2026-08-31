// POST /api/articles/:slug/like — increment the like counter.
import db from "../../../../../db";

export function POST({ params }: { params: { slug: string } }) {
  db._db.run("UPDATE articles SET likes = likes + 1 WHERE slug = ?", [params.slug]);
  const row = db._db.query("SELECT likes FROM articles WHERE slug = ?").get(params.slug) as
    | { likes: number }
    | undefined;
  return { likes: row?.likes ?? 0 };
}

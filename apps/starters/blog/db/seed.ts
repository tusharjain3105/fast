import type { Database } from "bun:sqlite";

// Run with: fast db:seed   (or "Run seed" in Studio's Database panel)
export default async function seed(db: Database): Promise<void> {
  const now = new Date().toISOString();

  // Demo user - sign in with demo@fast.dev / password123
  db.run("INSERT INTO users (email, passwordHash, createdAt) VALUES (?, ?, ?)", [
    "demo@fast.dev",
    await Bun.password.hash("password123"),
    now,
  ]);
  // These sign in with an emailed code instead of the password (in dev, read it in .fast/outbox)
  for (const email of ["codes@fast.dev", "otp@fast.dev"]) {
    db.run("INSERT INTO users (email, passwordHash, createdAt, prefersCode) VALUES (?, ?, ?, 1)", [
      email,
      await Bun.password.hash("password123"),
      now,
    ]);
  }
  const article = (
    slug: string,
    title: string,
    body: string,
    status: "draft" | "published",
    author: string,
  ): number =>
    Number(
      db.run(
        "INSERT INTO articles (slug, title, body, status, author, likes, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [slug, title, body, status, author, 0, now],
      ).lastInsertRowid,
    );

  const hello = article(
    "hello-fast",
    "Hello, Fast",
    "Fast is a fine-grained reactive framework on Bun. This blog is built with it - articles, comments, and likes are all backed by SQLite.",
    "published",
    "Ada",
  );
  article(
    "why-no-vdom",
    "Why no virtual DOM?",
    "Components run once. When a signal changes, only the exact DOM node that depends on it updates - no diffing, no re-renders.",
    "published",
    "Grace",
  );
  article(
    "draft-ideas",
    "Draft: things to write about",
    "Routing, layouts, the reactivity graph in Studio… (this one is still a draft).",
    "draft",
    "Ada",
  );

  // Foreign keys are enforced, so a comment names an article that exists.
  db.run("INSERT INTO comments (articleId, author, body, createdAt) VALUES (?, ?, ?, ?)", [
    hello,
    "Linus",
    "Nice - love that it's just the platform.",
    now,
  ]);
}

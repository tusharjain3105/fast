import { compute, For, query, Show, state, url } from "@fast/core";

import { Button } from "../../_ui/button";
import { Input } from "../../_ui/input";
import { articlesQuery } from "../../page";

interface ArticleRow {
  id: number;
  slug: string;
  title: string;
  body: string;
  author: string;
  likes: number;
  createdAt: string;
}
interface CommentRow {
  id: number;
  author: string;
  body: string;
  createdAt: string;
}

function loadArticle(
  slug: string,
): Promise<{ article: ArticleRow | null; comments: CommentRow[] }> {
  if (typeof window === "undefined") {
    return import("../../../lib/articles.server").then((m) => {
      // No session on the server: published only. The browser refetches with the cookie.
      const found = m.findArticleWithComments(slug, null);
      return {
        article: (found.article as ArticleRow | null) ?? null,
        comments: found.comments as CommentRow[],
      };
    });
  }
  return fetch(`/api/articles/${slug}`).then((r) =>
    r.ok ? r.json() : { article: null, comments: [] },
  );
}

// Module-level + exported so the SSR pipeline awaits its _ssrPromise. Reads the slug
// from url.params (populated by the server before this module evaluates).
export const articleQuery = query(() => loadArticle(url.params?.slug ?? ""));

export default function ArticlePage({ slug }: { slug: string }) {
  const q = articleQuery;
  const article = compute<ArticleRow | null>(() => q.data.value?.article ?? null);
  const comments = compute<CommentRow[]>(() => q.data.value?.comments ?? []);
  const likes = compute(() => q.data.value?.article?.likes ?? 0);

  const commentAuthor = state("");
  const commentBody = state("");
  const posting = state(false);

  async function like(): Promise<void> {
    await fetch(`/api/articles/${slug}/like`, { method: "POST" });
    q.refetch();
    // Home shows like counts from its own query, which nothing else refreshes.
    articlesQuery.refetch();
  }

  async function addComment(): Promise<void> {
    if (!commentBody.value.trim()) return;
    posting.value = true;
    await fetch(`/api/articles/${slug}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ author: commentAuthor.value, body: commentBody.value }),
    });
    commentBody.value = "";
    posting.value = false;
    q.refetch();
  }

  return (
    <div className="space-y-6">
      <Show
        when={compute(() => article.value !== null)}
        fallback={
          <p className="text-muted-foreground" data-testid="not-found">
            Loading…
          </p>
        }
      >
        <article className="space-y-4">
          <h1 className="text-3xl font-bold tracking-tight" data-testid="article-title">
            {compute(() => article.value?.title ?? "")}
          </h1>
          <p className="text-sm text-muted-foreground">
            by {compute(() => article.value?.author ?? "")}
          </p>
          <p className="whitespace-pre-wrap leading-relaxed" data-testid="article-body">
            {compute(() => article.value?.body ?? "")}
          </p>
          <Button onClick={() => void like()} data-testid="like-btn">
            ♥ Like ({likes})
          </Button>
        </article>

        <section className="space-y-4 border-t border-border pt-6">
          <h2 className="text-lg font-semibold">
            Comments ({compute(() => comments.value.length)})
          </h2>

          <For each={comments}>
            {(c: CommentRow) =>
              (
                <div
                  key={String(c.id)}
                  className="rounded-md border border-border p-3"
                  data-testid="comment"
                >
                  <p className="text-sm font-medium">{c.author}</p>
                  <p className="text-sm text-muted-foreground">{c.body}</p>
                </div>
              ) as Node
            }
          </For>

          <div className="space-y-2">
            <Input
              value={commentAuthor.value}
              placeholder="Your name (optional)"
              onInput={(e: Event) => (commentAuthor.value = (e.target as HTMLInputElement).value)}
            />
            <Input
              value={commentBody.value}
              placeholder="Add a comment…"
              onInput={(e: Event) => (commentBody.value = (e.target as HTMLInputElement).value)}
            />
            <Button onClick={() => void addComment()} data-testid="comment-submit">
              Post comment
            </Button>
          </div>
        </section>
      </Show>
    </div>
  );
}

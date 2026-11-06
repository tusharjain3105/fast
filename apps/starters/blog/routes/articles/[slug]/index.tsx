import {
  compute,
  For,
  type LoaderArgs,
  type PageProps,
  Show,
  state,
  type TitleContext,
} from "@fast/core";

import { articleForRequest } from "../../../lib/articles.server";
import { Button } from "../../_ui/button";
import { Input } from "../../_ui/input";
import { articlesQuery } from "../../index";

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
interface ArticleData {
  article: ArticleRow | null;
  comments: CommentRow[];
}

// Per request, with the visitor's session, so each URL renders its own article
// on the server and an author sees their own draft.
export async function loader({
  params,
  request,
}: LoaderArgs<"/articles/[slug]">): Promise<ArticleData> {
  const found = await articleForRequest(params.slug, request);
  return { article: found.article as ArticleRow | null, comments: found.comments as CommentRow[] };
}

export const title = (_params: { slug: string }, { data }: TitleContext<typeof loader>): string =>
  data.article?.title ?? "Article not found";

// The article's opening, as its meta and Open Graph description.
export const description = (
  _params: { slug: string },
  { data }: TitleContext<typeof loader>,
): string | undefined => data.article?.body.slice(0, 160);

export default function ArticlePage({ params, data }: PageProps<typeof loader>) {
  const slug = String(params.slug);
  const current = state<ArticleData>(data);
  const article = compute<ArticleRow | null>(() => current.value.article);
  const comments = compute<readonly CommentRow[]>(() => current.value.comments);
  const likes = compute(() => current.value.article?.likes ?? 0);

  async function refresh(): Promise<void> {
    const res = await fetch(`/api/articles/${slug}`);
    if (res.ok) current.value = (await res.json()) as ArticleData;
  }

  const commentAuthor = state("");
  const commentBody = state("");
  const posting = state(false);

  async function like(): Promise<void> {
    // A JSON body: a bodyless post would need the CSRF token (PRD-78), JSON never does.
    await fetch(`/api/articles/${slug}/like`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    await refresh();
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
    await refresh();
  }

  return (
    <div className="space-y-6">
      <Show
        when={compute(() => article.value !== null)}
        fallback={
          <p className="text-muted-foreground" data-testid="not-found">
            Article not found.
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

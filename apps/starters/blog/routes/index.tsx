import { For, routes, Show } from "@fast/core";

import { type Article, listArticles } from "../lib/articles.server";
import type { PageProps } from "./$types";

export function loader(): { articles: Article[] } {
  return { articles: listArticles("published") };
}

export const title = "Articles";

export default function Home({ data }: PageProps<typeof loader>): Node {
  const articles = data.articles;

  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-bold tracking-tight">Articles</h1>

      <Show when={Object.is(articles.length, 0)}>
        <p className="text-muted-foreground" data-testid="empty">
          No articles yet.{" "}
          <a href={routes.new.index} className="underline">
            Write the first one →
          </a>
        </p>
      </Show>

      <Show when={articles.length > 0}>
        <For each={articles}>
          {(a) => (
            <a
              key={a.slug}
              href={routes.articles.slug.index({ slug: a.slug })}
              data-testid="article-link"
              className="block rounded-card border border-border bg-card p-6 transition hover:border-ring"
            >
              <h2 className="text-lg font-semibold tracking-tight">{a.title}</h2>
              <p className="mt-2 text-muted-foreground">
                {a.body.length > 140 ? `${a.body.slice(0, 140)}…` : a.body}
              </p>
              <p className="mt-3 text-sm text-muted-foreground">
                by {a.author} · ♥ {a.likes}
              </p>
            </a>
          )}
        </For>
      </Show>
    </div>
  );
}

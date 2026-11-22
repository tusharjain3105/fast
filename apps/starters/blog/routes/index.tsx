import { compute, For, query, routes, Show } from "@fast/core";

import { articleListChanged } from "../lib/article-list";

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

// Server reads the DB directly; the client fetches the API route. This avoids both
// SSR self-fetch (relative URLs don't resolve server-side) and the client blanking
// hydrated data (the browser bun:sqlite stub returns []).
export function loadArticles(status: "published" | "draft"): Promise<{ articles: Article[] }> {
  if (typeof window === "undefined") {
    // Dynamic, and behind the .server marker: a static import would carry the
    // query and the schema it names into the browser bundle.
    return import("../lib/articles.server").then((m) => ({ articles: m.listArticles(status) }));
  }
  return fetch(`/api/articles?status=${status}`).then((r) => r.json());
}

// Exported so the SSR pipeline awaits its _ssrPromise and serializes the data for
// hydration - without this the client For double-renders the list.
export const articlesQuery = query(() => {
  // Read so a like on an article page refetches this list.
  void articleListChanged.value;
  return loadArticles("published");
});

export const title = "Articles";

export default function Home() {
  const articles = compute<readonly Article[]>(() => articlesQuery.data.value?.articles ?? []);

  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-bold tracking-tight">Articles</h1>

      <Show when={compute(() => articles.value.length === 0 && !articlesQuery.loading.value)}>
        <p className="text-muted-foreground" data-testid="empty">
          No articles yet.{" "}
          <a href={routes.new.index} className="underline">
            Write the first one →
          </a>
        </p>
      </Show>

      <Show when={compute(() => articles.value.length > 0)}>
        <For each={articles}>
          {(a: Article) =>
            (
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
            ) as Node
          }
        </For>
      </Show>
    </div>
  );
}

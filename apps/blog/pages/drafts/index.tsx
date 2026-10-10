import { compute, For, query, Show } from "@fast/core";

import type { Article } from "../index";

// Drafts are per user, and a page renders on the server without the session, so
// only the browser fetches them (the API route checks the session). The query
// lives in the component, not at module level: the client imports every route
// module on boot, and a module-level query would fire on every page.
function loadDrafts(): Promise<{ articles: Article[] }> {
  if (typeof window === "undefined") return Promise.resolve({ articles: [] });
  return fetch("/api/articles?status=draft").then((r) => r.json());
}

export default function Drafts() {
  const draftsQuery = query(() => loadDrafts());
  const drafts = compute<Article[]>(() => draftsQuery.data.value?.articles ?? []);

  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-bold tracking-tight">Drafts</h1>

      <Show when={compute(() => drafts.value.length === 0 && !draftsQuery.loading.value)}>
        <p className="text-muted-foreground" data-testid="empty-drafts">
          No drafts.{" "}
          <a href="/new" className="underline">
            Start writing →
          </a>
        </p>
      </Show>

      <For each={drafts}>
        {(a: Article) =>
          (
            <div
              key={a.slug}
              className="rounded-md border border-border p-4"
              data-testid="draft-item"
            >
              <a href={`/articles/${a.slug}`} className="font-medium hover:underline">
                {a.title}
              </a>
              <p className="mt-1 text-sm text-muted-foreground">by {a.author}</p>
            </div>
          ) as Node
        }
      </For>
    </div>
  );
}

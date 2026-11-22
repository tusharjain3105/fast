import { compute, For, routes, Show, state } from "@fast/core";

import { draftsForRequest } from "../../lib/articles.server";
import type { Article } from "../index";
import type { LoaderArgs, PageProps } from "./$types";

// Drafts are per user: the loader reads the session from this request, so the
// server renders the right list and the browser fetches nothing on load.
export async function loader({ request }: LoaderArgs): Promise<{ articles: Article[] }> {
  return { articles: (await draftsForRequest(request)) as Article[] };
}

export const title = "Drafts";
// Per user, behind sign-in: not for search engines.
export const sitemap = false;

export default function Drafts({ data }: PageProps<typeof loader>) {
  const drafts = state<Article[]>(data.articles);

  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-bold tracking-tight">Drafts</h1>

      <Show when={compute(() => drafts.value.length === 0)}>
        <p className="text-muted-foreground" data-testid="empty-drafts">
          No drafts.{" "}
          <a href={routes.new.index} className="underline">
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
              <a
                href={routes.articles.slug.index({ slug: a.slug })}
                className="font-medium hover:underline"
              >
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

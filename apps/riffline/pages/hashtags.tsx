// One file, one URL, both audiences.
//
// A browser navigation renders the page; a fetch() gets JSON; a POST follows a
// tag. The handlers below are removed from the client build, and the module
// they read the database through is `.server`, so neither the query nor the
// SQLite driver reaches the browser.
import { compute, For, Show, state } from "@fast/core";

// The only server-side import, and it is marked. Everything the handlers reach
// for lives behind it, so the client build has exactly one module to stub.
import { followTagForRequest, type TrendingTag, trendingResponse } from "../lib/hashtags.server";
import { post, RequestFailed } from "./_ui/api";
import { viewer } from "./_ui/session";

export const title = "Hashtags · Riffline";

export function GET({ query }: { query: Record<string, string> }) {
  return trendingResponse(query.limit);
}

export function POST({ request, body }: { request: Request; body?: { tag?: string } }) {
  return followTagForRequest(request, body?.tag ?? "");
}

export default function HashtagsPage() {
  const tags = state<TrendingTag[]>([]);
  const error = state<string | null>(null);

  if (typeof window !== "undefined") {
    // Same URL the page was served from. The server told the browser HTML
    // because it was a navigation; this fetch gets the JSON instead.
    void fetch("/hashtags")
      .then((r) => r.json())
      .then((d: { tags: TrendingTag[] }) => {
        tags.value = d.tags;
      })
      .catch(() => {});
  }

  async function follow(tag: string): Promise<void> {
    error.value = null;
    try {
      await post("/hashtags", { tag });
    } catch (e) {
      error.value = e instanceof RequestFailed ? e.message : "Could not follow that tag.";
    }
  }

  return (
    <div>
      <h1 className="page-title">Hashtags</h1>
      <p className="page-sub">
        Ranked by live riffs carrying the tag. This page and the JSON behind it are the same file
        and the same URL.
      </p>

      <Show when={compute(() => error.value !== null)}>
        <p className="notice notice-error" data-testid="hashtags-error">
          {compute(() => error.value ?? "")}
        </p>
      </Show>

      <Show
        when={compute(() => tags.value.length > 0)}
        fallback={
          (
            <p className="empty" data-testid="hashtags-empty">
              No hashtags yet.
            </p>
          ) as Node
        }
      >
        <table className="admin-table" data-testid="hashtags-table">
          <thead>
            <tr>
              <th>Tag</th>
              <th>Riffs</th>
              <th>Reactions</th>
              <th>Followers</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <For each={tags}>
              {(t: TrendingTag) =>
                (
                  <tr key={t.tag} data-testid="hashtag-row">
                    <td>
                      <a className="tag" href={`/tag/${t.tag}`}>
                        #{t.tag}
                      </a>
                    </td>
                    <td>{String(t.riffs)}</td>
                    <td>{String(t.reactions)}</td>
                    <td>{String(t.followers)}</td>
                    <td>
                      <Show when={compute(() => viewer.user !== null)}>
                        <button
                          type="button"
                          className="pill"
                          data-testid={`follow-${t.tag}`}
                          onClick={() => follow(t.tag)}
                        >
                          Follow
                        </button>
                      </Show>
                    </td>
                  </tr>
                ) as Node
              }
            </For>
          </tbody>
        </table>
      </Show>
    </div>
  );
}

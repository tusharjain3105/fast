import { compute, For, Show } from "@fast/core";

import { istDayOf } from "../../server/domain/dates";
import { type RecentSearch, recentSearches } from "../../stores/recent-searches";
import { formatDate } from "../format";

function linkFor(search: RecentSearch): string {
  const query = new URLSearchParams({ from: search.from, to: search.to });
  // A date that has passed would only be refused: the search page then picks tomorrow.
  if (search.date >= istDayOf(Date.now())) query.set("date", search.date);
  return `/search?${query.toString()}`;
}

/** Searches made in this browser; empty on the server and in a new browser. */
export function RecentSearches(): Node {
  return (
    <Show when={compute(() => recentSearches.value.length > 0)}>
      <section className="grid gap-2" aria-label="Recent searches">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">
          Recent searches
        </h2>
        <ul className="flex flex-wrap gap-2">
          <For each={recentSearches}>
            {(search: RecentSearch) => (
              <li key={`${search.from}-${search.to}`}>
                <a
                  data-testid="recent-search"
                  href={linkFor(search)}
                  className="inline-flex items-baseline gap-2 rounded-lg border border-line bg-surface px-3 py-1.5 text-sm hover:border-action"
                  title={`${search.fromName} to ${search.toName}`}
                >
                  <span className="font-display font-semibold">
                    {search.from} → {search.to}
                  </span>
                  <span className="text-xs text-muted">{formatDate(search.date)}</span>
                </a>
              </li>
            )}
          </For>
        </ul>
      </section>
    </Show>
  ) as Node;
}

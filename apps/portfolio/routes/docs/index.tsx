import { compute, For, Show, state } from "@fast/core";

import { groups } from "./_catalog";

export const title = "Documentation";

export default function DocumentationIndex() {
  const filter = state("");
  const matches = compute(() => {
    const words = filter.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) return groups;
    return groups
      .map((group) => ({
        ...group,
        pages: group.pages.filter((page) =>
          words.every((word) =>
            `${group.label} ${page.title} ${page.href} ${page.keywords}`
              .toLowerCase()
              .includes(word),
          ),
        ),
      }))
      .filter((group) => group.pages.length > 0);
  });

  return (
    <>
      <div class="eyebrow">Build on FAST</div>
      <h1>Documentation</h1>
      <p>
        Start an app, understand how FAST works, or find an API. This index covers every page in the
        framework documentation.
      </p>
      <label class="docs-search">
        Filter topics
        <input
          type="search"
          placeholder="Try sessions, SQLite or server functions"
          value={filter.value}
          onInput={(event) => (filter.value = (event.currentTarget as HTMLInputElement).value)}
        />
      </label>
      <p aria-live="polite" class="docs-quiet">
        {matches.value.reduce((sum, group) => sum + group.pages.length, 0)} topics
      </p>
      <Show when={matches.value.length === 0}>
        <p>No topics match. Try a shorter search.</p>
      </Show>
      <div class="docs-groups">
        <For each={matches.value}>
          {(group) => (
            <section>
              <h2>{group.label}</h2>
              <ul>
                <For each={group.pages}>
                  {(page) => (
                    <li>
                      <a href={page.href}>{page.title}</a>
                    </li>
                  )}
                </For>
              </ul>
            </section>
          )}
        </For>
      </div>
    </>
  );
}

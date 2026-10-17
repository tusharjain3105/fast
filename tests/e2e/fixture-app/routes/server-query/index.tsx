import { query, url } from "@fast/core";

let fetches = 0;
const moduleId = Math.random().toString(36).slice(2, 8);

export const moduleQuery = query(
  async () => {
    fetches += 1;
    return { who: url.query.who ?? "nobody", fetch: fetches, href: url.href };
  },
  { key: "server-query-module" },
);

export default function ServerQueryPage() {
  const local = query(async () => ({ who: url.query.who ?? "nobody" }), {
    key: "server-query-local",
  });
  return (
    <section>
      <p data-testid="sq-url">{url.query.who ?? "nobody"}</p>
      <p data-testid="sq-module">{moduleQuery.data.value?.who ?? "none"}</p>
      <p data-testid="sq-module-fetch">{String(moduleQuery.data.value?.fetch ?? 0)}</p>
      <p data-testid="sq-module-id">{moduleId}</p>
      <p data-testid="sq-module-href">{moduleQuery.data.value?.href ?? ""}</p>
      <p data-testid="sq-local">{local.data.value?.who ?? "loading"}</p>
    </section>
  );
}

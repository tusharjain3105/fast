// PRD-69: a module-level query, which runs when this module is imported: in the browser,
// only once this page is visited.
import { compute, query } from "@fast/core";

export const otherQuery = query((): Promise<{ from: string }> =>
  typeof window === "undefined"
    ? Promise.resolve({ from: "server" })
    : fetch("/lazy/hits?from=other").then((r) => r.json() as Promise<{ from: string }>),
);

export const title = "Lazy other";

export default function LazyOther() {
  return (
    <section>
      <h2 data-testid="lazy-other-label">other page</h2>
      <p data-testid="lazy-other">{compute(() => otherQuery.data.value?.from ?? "loading")}</p>
      <a href="/lazy" data-testid="lazy-to-index">
        index
      </a>
    </section>
  );
}

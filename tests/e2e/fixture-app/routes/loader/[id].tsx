import { compute, state } from "@fast/core";

import type { LoaderArgs, PageProps } from "./$types";

// Counts loader calls per process: a per-request loader runs once per request,
// not once per module evaluation.
let calls = 0;

export async function loader({
  params,
  query,
}: LoaderArgs): Promise<{ id: string; tab: string; when: Date; calls: number }> {
  calls += 1;
  return { id: params.id, tab: query.tab ?? "", when: new Date(Date.UTC(2026, 0, 2)), calls };
}

export default function LoaderPage({ data }: PageProps<typeof loader>): Node {
  const bumps = state(0);
  return (
    <section>
      <h1 data-testid="loader-id">{`loader-${data.id}`}</h1>
      <p data-testid="loader-tab">{`tab-${data.tab}`}</p>
      {/* The loader returns a Date; the page receives it as JSON delivers it, a string. */}
      <p data-testid="loader-when">{data.when}</p>
      <button type="button" data-testid="bump" onClick={() => (bumps.value += 1)}>
        {compute(() => String(bumps.value))}
      </button>
      <a href="/loader/2" data-testid="go-two">
        Two
      </a>
      <a href="/loader/1?tab=x" data-testid="go-tab">
        Tab
      </a>
    </section>
  ) as Node;
}

import { error, type LoaderArgs, type PageProps } from "@fast/core";

// PRD-74 FR7: a loader answers with the status of a thrown error(status).
export async function loader({
  params,
  url,
}: LoaderArgs<"/http-error/[kind]">): Promise<{ path: string; tab: string }> {
  if (params.kind === "missing") throw error(404, "No such thing");
  if (params.kind === "forbidden") throw error(403);
  return { path: url.pathname, tab: url.searchParams.get("tab") ?? "" };
}

export default function HttpErrorPage({ data }: PageProps<typeof loader>): Node {
  return (
    <section>
      <p data-testid="error-path">{`path-${data.path}`}</p>
      <p data-testid="error-tab">{`tab-${data.tab}`}</p>
    </section>
  ) as Node;
}

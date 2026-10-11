import type { PageProps } from "@fast/core";

// PRD-93: a loader page whose target shares its id with /hash, so a scroll that
// ran before the data arrived would land on the old page's element.
export async function loader(): Promise<{ label: string }> {
  return { label: "Loaded second" };
}

export default function HashLoadedPage({ data }: PageProps<typeof loader>): Node {
  return (
    <div data-testid="hash-loaded-page">
      <section style={{ height: "3000px" }} />
      <h2 id="second" data-testid="hash-loaded-target">
        {data.label}
      </h2>
      <section style={{ height: "2000px" }} />
    </div>
  ) as Node;
}

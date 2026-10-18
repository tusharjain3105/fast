import type { LoaderArgs, PageProps, TitleContext } from "@fast/core";

export function loader({ params }: LoaderArgs<"/titles/item/[id]">): { name: string } {
  return { name: `Item ${params.id}` };
}

export const title = (_params: { id: string }, { data }: TitleContext<typeof loader>): string =>
  data.name;

export default function TitlesItem({ data }: PageProps<typeof loader>): Node {
  return <p data-testid="titles-page">{data.name}</p>;
}

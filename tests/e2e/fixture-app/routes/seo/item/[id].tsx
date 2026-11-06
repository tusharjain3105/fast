import type { LoaderArgs, PageProps, TitleContext } from "@fast/core";

export function loader({ params }: LoaderArgs<"/seo/item/[id]">): { name: string } {
  return { name: `Item ${params.id}` };
}

export const title = (_params: { id: string }, { data }: TitleContext<typeof loader>): string =>
  data.name;
export const description = (
  _params: { id: string },
  { data }: TitleContext<typeof loader>,
): string => `About ${data.name}`;
export const image = "https://cdn.example.com/item.png";

export default function SeoItem({ data }: PageProps<typeof loader>): Node {
  return <p data-testid="seo-page">{data.name}</p>;
}

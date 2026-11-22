import { SSR_ITEMS } from "../../shared/page.ts";

// Declared: the suite measures a page rendered per request, as the other apps render it.
export const renderMode = "ssr";

export default function Ssr(): Node {
  return (
    <main>
      <h1>Items</h1>
      <ul>
        {SSR_ITEMS.map((item) => (
          <li data-id={item.id}>{item.name}</li>
        ))}
      </ul>
    </main>
  );
}

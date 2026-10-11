import { SSR_ITEMS } from "../../shared/page.ts";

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

import type { ReactNode } from "react";

import { SSR_ITEMS } from "../../../shared/page.ts";

// Rendered on every request: no static prerender, no full-route cache.
export const dynamic = "force-dynamic";

export default function Ssr(): ReactNode {
  return (
    <main>
      <h1>Items</h1>
      <ul>
        {SSR_ITEMS.map((item) => (
          <li key={item.id} data-id={item.id}>
            {item.name}
          </li>
        ))}
      </ul>
    </main>
  );
}

import { For } from "solid-js";
import type { JSX } from "solid-js";

import { SSR_ITEMS } from "../../../shared/page.ts";

export default function Ssr(): JSX.Element {
  return (
    <main>
      <h1>Items</h1>
      <ul>
        <For each={SSR_ITEMS}>{(item) => <li data-id={item.id}>{item.name}</li>}</For>
      </ul>
    </main>
  );
}

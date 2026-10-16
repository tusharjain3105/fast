// PRD-112: the reported pattern, a layout binding an input to a store default
// imported from stores/.
import { compute } from "@fast/core";

import globalStore from "../../stores/global.store";

export default function SharedStoreLayout({ children }: { children?: Node }) {
  return (
    <div data-testid="shared-store-layout">
      <input data-testid="layout-search" bind:value={globalStore.search} />
      {/* A member read of an imported store is not compute wrapped by the compiler. */}
      <p data-testid="layout-search-out">{compute(() => globalStore.search)}</p>
      {children}
    </div>
  );
}

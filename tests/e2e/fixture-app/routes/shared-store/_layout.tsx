// PRD-112: the reported pattern, a layout binding an input to a store default
// imported from stores/ and reading it back.
import globalStore from "../../stores/global.store";

export default function SharedStoreLayout({ children }: { children?: Node }) {
  return (
    <div data-testid="shared-store-layout">
      <input data-testid="layout-search" bind:value={globalStore.search} />
      <p data-testid="layout-search-out">{globalStore.search}</p>
      {children}
    </div>
  );
}

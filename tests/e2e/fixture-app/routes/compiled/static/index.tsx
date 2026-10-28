// /compiled for a page `fast build` pre-renders to HTML (PRD-104).
import { Show, state } from "@fast/core";

export const renderMode = "static";

let hiddenRan = false;

function Hidden(): Node {
  hiddenRan = true;
  return <p data-testid="compiled-hidden">hidden</p>;
}

export default function CompiledStaticPage() {
  const count = state(3);
  return (
    <section data-testid="compiled-page">
      <p data-testid="compiled-count">count {count.value}</p>
      <Show when={false} fallback={<p data-testid="compiled-fallback">fallback</p>}>
        <Hidden />
      </Show>
      <p data-testid="compiled-hidden-ran">{`hidden ran: ${String(hiddenRan)}`}</p>
    </section>
  );
}

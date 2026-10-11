// /compiled for an ISR page, rendered and cached by `fast start` (PRD-104).
import { Show, state } from "@fast/core";

export const renderMode = "isr";

let hiddenRan = false;

function Hidden(): Node {
  hiddenRan = true;
  return <p data-testid="compiled-hidden">hidden</p>;
}

export default function CompiledIsrPage() {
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

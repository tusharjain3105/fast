// Server output only the Fast compiler produces, so a built app's HTML can be
// checked against dev (PRD-104).
import { Show, state } from "@fast/core";

// Set by the hidden branch's body. Read by a sibling after the <Show>, so the
// HTML records whether the server built a branch it never shows.
let hiddenRan = false;

function Hidden(): Node {
  hiddenRan = true;
  return <p data-testid="compiled-hidden">hidden</p>;
}

export default function CompiledPage() {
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

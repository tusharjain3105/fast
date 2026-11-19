import { state } from "@fast/core";

import { boom } from "../../server/riffs.server";
import { addVisit } from "../../server/trace.server";

// PRD-85 task 3: a page for the mini studio's spec. A server function that runs SQL, one
// that throws and is left uncaught, and a component with a signal of its own to inspect.
function Counter() {
  const count = state(0);
  return (
    <section data-testid="mini-counter">
      <span data-testid="mini-count">{count.value}</span>
      <button data-testid="mini-inc" onClick={() => count.value++}>
        Add one
      </button>
    </section>
  );
}

export default function MiniPage() {
  const visits = state(0);
  return (
    <main>
      <h1 data-testid="mini-title">Mini studio</h1>
      <p data-testid="mini-visits">{visits.value}</p>
      <button
        data-testid="mini-visit"
        onClick={async () => {
          visits.value = await addVisit("mini studio");
        }}
      >
        Visit
      </button>
      <button data-testid="mini-boom" onClick={() => boom()}>
        Break
      </button>
      <Counter />
    </main>
  );
}

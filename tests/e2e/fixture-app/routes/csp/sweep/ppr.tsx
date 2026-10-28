// PRD-77 task 5: the CSP sweep's ppr page, its button in the per-request hole.
import { Dynamic, state } from "@fast/core";

export const renderMode = "ppr";

function Hole(): Node {
  const clicks = state(0);
  return (
    <button type="button" data-testid="sweep-click" onClick={() => clicks.value++}>
      {clicks.value}
    </button>
  );
}

export default function SweepPpr() {
  return (
    <section data-testid="sweep-page">
      <h1 data-testid="sweep-mode">ppr</h1>
      <Dynamic fallback={<p>loading</p>}>
        <Hole />
      </Dynamic>
    </section>
  );
}

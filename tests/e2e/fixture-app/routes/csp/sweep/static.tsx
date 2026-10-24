// PRD-77 task 5: the CSP sweep's static page.
import { state } from "@fast/core";

export const renderMode = "static";

export default function SweepStatic() {
  const clicks = state(0);
  return (
    <section data-testid="sweep-page">
      <h1 data-testid="sweep-mode">static</h1>
      <button type="button" data-testid="sweep-click" onClick={() => clicks.value++}>
        {clicks.value}
      </button>
    </section>
  );
}

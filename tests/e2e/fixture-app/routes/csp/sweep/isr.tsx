// PRD-77 task 5: the CSP sweep's isr page.
import { state } from "@fast/core";

export const renderMode = "isr";

export default function SweepIsr() {
  const clicks = state(0);
  return (
    <section data-testid="sweep-page">
      <h1 data-testid="sweep-mode">isr</h1>
      <button type="button" data-testid="sweep-click" onClick={() => clicks.value++}>
        {clicks.value}
      </button>
    </section>
  );
}

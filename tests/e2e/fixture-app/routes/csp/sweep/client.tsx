// PRD-77 task 5: the CSP sweep's client page.
import { state } from "@fast/core";

export const renderMode = "client";

export default function SweepClient() {
  const clicks = state(0);
  return (
    <section data-testid="sweep-page">
      <h1 data-testid="sweep-mode">client</h1>
      <button type="button" data-testid="sweep-click" onClick={() => clicks.value++}>
        {clicks.value}
      </button>
    </section>
  );
}

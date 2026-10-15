// PRD-110: an ISR page inside three layouts.
import { state } from "@fast/core";

export const renderMode = "isr";

export default function DeepIsrPage() {
  const clicks = state(0);
  return (
    <section data-testid="deep-isr-page">
      <button type="button" data-testid="page-counter" onClick={() => clicks.value++}>
        {clicks.value}
      </button>
    </section>
  );
}

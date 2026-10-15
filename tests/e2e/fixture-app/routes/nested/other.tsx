// PRD-110: a second page under nested/, for navigation that keeps its layout.
import { state } from "@fast/core";

export default function NestedOtherPage() {
  const clicks = state(0);
  return (
    <section data-testid="nested-other-page">
      <button type="button" data-testid="page-counter" onClick={() => clicks.value++}>
        {clicks.value}
      </button>
    </section>
  );
}

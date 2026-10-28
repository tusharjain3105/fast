// PRD-110: a page inside the root and nested/ layouts.
import { state } from "@fast/core";

export default function NestedPage() {
  const clicks = state(0);
  return (
    <section data-testid="nested-page">
      <button type="button" data-testid="page-counter" onClick={() => clicks.value++}>
        {clicks.value}
      </button>
    </section>
  );
}

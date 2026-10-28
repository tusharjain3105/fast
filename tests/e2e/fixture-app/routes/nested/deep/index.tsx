// PRD-110: an SSR page inside three layouts: root, nested/ and nested/deep/.
import { state } from "@fast/core";

export default function DeepPage() {
  const clicks = state(0);
  return (
    <section data-testid="deep-page">
      <button type="button" data-testid="page-counter" onClick={() => clicks.value++}>
        {clicks.value}
      </button>
    </section>
  );
}

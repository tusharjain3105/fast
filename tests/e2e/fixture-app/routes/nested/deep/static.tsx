// PRD-110: a static page inside three layouts; the pre-render nests them too.
import { state } from "@fast/core";

export const renderMode = "static";

export default function DeepStaticPage() {
  const clicks = state(0);
  return (
    <section data-testid="deep-static-page">
      <button type="button" data-testid="page-counter" onClick={() => clicks.value++}>
        {clicks.value}
      </button>
    </section>
  );
}

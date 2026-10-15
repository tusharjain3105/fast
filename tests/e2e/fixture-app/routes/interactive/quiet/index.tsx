// PRD-103: a static page that opts out of client JavaScript.
import { state } from "@fast/core";

export const renderMode = "static";
export const hydrate = false;

export default function QuietPage() {
  const clicks = state(0);
  return (
    <section data-testid="quiet-page">
      <button type="button" data-testid="quiet-click" onClick={() => clicks.value++}>
        {clicks.value}
      </button>
    </section>
  );
}

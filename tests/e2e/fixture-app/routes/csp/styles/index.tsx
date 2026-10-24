// PRD-77 task 4: a static (hashed) page whose client navigation brings in new stylesheets.
import { state } from "@fast/core";

export const renderMode = "static";

export default function CspStylesStatic() {
  const clicks = state(0);
  return (
    <section data-testid="csp-styles">
      <button type="button" data-testid="csp-styles-click" onClick={() => clicks.value++}>
        {clicks.value}
      </button>
      <a href="/csp/styles/next" data-testid="csp-styles-next">
        next
      </a>
      <a href="/csp/styles/server" data-testid="csp-styles-server">
        server
      </a>
    </section>
  );
}

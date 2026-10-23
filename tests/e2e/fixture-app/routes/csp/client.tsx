// PRD-77: a client-rendered page, booted and kept interactive under the enforced CSP.
import { state } from "@fast/core";

export const renderMode = "client";

export default function CspClientPage() {
  const clicks = state(0);
  return (
    <section data-testid="csp-client">
      <button type="button" data-testid="csp-client-click" onClick={() => clicks.value++}>
        {clicks.value}
      </button>
    </section>
  );
}

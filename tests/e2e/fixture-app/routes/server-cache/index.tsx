// An ISR page that renders module-level state other requests try to write. On
// the server that state keeps its initial value, so the fill caches that (PRD-117).
import { url } from "@fast/core";

import { shared } from "../../stores/server-state.store";

export const renderMode = "isr";
export const revalidate = 300;

export default function ServerCachePage() {
  return (
    <section>
      <p data-testid="sc-shared">{shared.mode}</p>
      <p data-testid="sc-url">{url.pathname}</p>
    </section>
  );
}

// An ISR page that renders module-level state another request wrote. Reading
// it is not a request read, so the fill is cached with whatever it held.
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

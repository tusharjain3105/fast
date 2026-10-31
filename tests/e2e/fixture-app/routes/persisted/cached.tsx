// PRD-140: a static page renders the initial theme for every visitor, so the browser
// applies the cookie right after hydration.
import { theme } from "../../stores/persisted.store";

export const renderMode = "static";

export default function PersistedCached(): Node {
  return (
    <section data-testid="persisted-cached">
      <p data-testid="pc-theme">{theme.value}</p>
    </section>
  );
}

// PRD-110: a layout below the root one. It wraps every page under nested/ inside
// routes/_layout.tsx, and its counter must survive navigation within nested/.
import { state, type LayoutProps } from "@fast/core";

// Differs between the two renders, so a layout re-rendered in the browser shows it.
const renderedOn = typeof window === "undefined" ? "server" : "browser";

export default function NestedLayout({ children }: LayoutProps) {
  const clicks = state(0);
  return (
    <div data-testid="nested-layout">
      <nav style={{ display: "flex", gap: "1rem" }}>
        <a href="/nested" data-testid="link-nested">
          nested
        </a>
        <a href="/nested/other" data-testid="link-nested-other">
          other
        </a>
        <a href="/nested/deep" data-testid="link-nested-deep">
          deep
        </a>
        <a href="/nested-sibling" data-testid="link-nested-sibling">
          sibling
        </a>
      </nav>
      <p data-testid="nested-rendered-on">{renderedOn}</p>
      <button type="button" data-testid="nested-layout-counter" onClick={() => clicks.value++}>
        {clicks.value}
      </button>
      {children}
    </div>
  );
}

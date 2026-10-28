// PRD-125: a layout titleTemplate wraps the title of every page under titles/, on a full
// load and on every client navigation.
import { state, type LayoutProps } from "@fast/core";

export const titleTemplate = "%s | Titles";

export default function TitlesLayout({ children }: LayoutProps) {
  const clicks = state(0);
  return (
    <div data-testid="titles-layout">
      <nav style={{ display: "flex", gap: "1rem" }}>
        <a href="/titles" data-testid="titles-home">
          home
        </a>
        <a href="/titles/hydrate" data-testid="titles-hydrate">
          hydrate
        </a>
        <a href="/titles/item/7" data-testid="titles-item">
          item
        </a>
        <a href="/titles/server" data-testid="titles-server">
          server
        </a>
        <a href="/titles/static" data-testid="titles-static">
          static
        </a>
        <a href="/titles/cached" data-testid="titles-cached">
          cached
        </a>
        <a href="/titles/untitled" data-testid="titles-untitled">
          untitled
        </a>
      </nav>
      <button type="button" data-testid="titles-counter" onClick={() => clicks.value++}>
        {clicks.value}
      </button>
      {children}
    </div>
  );
}

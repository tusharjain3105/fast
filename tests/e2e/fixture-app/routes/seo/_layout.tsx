// PRD-127: the description and Open Graph tags follow every client navigation, as the
// title does (PRD-125). The layout's description is the default for the pages beneath it.
import { type LayoutProps, state } from "@fast/core";

export const description = "The SEO section";

export default function SeoLayout({ children }: LayoutProps) {
  const clicks = state(0);
  return (
    <div data-testid="seo-layout">
      <nav style={{ display: "flex", gap: "1rem" }}>
        <a href="/seo" data-testid="seo-home">
          home
        </a>
        <a href="/seo/item/7" data-testid="seo-item">
          item
        </a>
        <a href="/seo/server" data-testid="seo-server">
          server
        </a>
        <a href="/seo/static" data-testid="seo-static">
          static
        </a>
        <a href="/seo/plain" data-testid="seo-plain">
          plain
        </a>
      </nav>
      <button type="button" data-testid="seo-counter" onClick={() => clicks.value++}>
        {clicks.value}
      </button>
      {children}
    </div>
  );
}

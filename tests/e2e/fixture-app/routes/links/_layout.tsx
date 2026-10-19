// PRD-133: the Tailwind data-[active=true]: pattern on links, with a string and a boolean
// data-active, an aria-[current=page]: link Fast marks, and activeClass.
import { state, url, type LayoutProps } from "@fast/core";

export default function LinksLayout({ children }: LayoutProps) {
  const clicks = state(0);
  return (
    <div>
      <nav style={{ display: "flex", gap: "1rem" }}>
        <a
          href="/links/x"
          class="text-sm data-[active=true]:underline"
          data-active={String(url.pathname === "/links/x")}
          data-testid="links-string"
        >
          x
        </a>
        <a
          href="/links/y"
          class="text-sm data-[active=true]:underline"
          data-active={url.pathname === "/links/y"}
          data-testid="links-bool"
        >
          y
        </a>
        <a
          href="/links/x?tab=1"
          class="text-sm aria-[current=page]:font-bold"
          data-testid="links-aria"
        >
          x with a query
        </a>
        <a href="/links/y" class="text-sm" activeClass="underline" data-testid="links-class">
          y with activeClass
        </a>
        <a href="/links/y" aria-current={false} data-testid="links-own">
          y, never marked
        </a>
      </nav>
      <button type="button" data-testid="links-counter" onClick={() => clicks.value++}>
        {clicks.value}
      </button>
      {children}
    </div>
  );
}

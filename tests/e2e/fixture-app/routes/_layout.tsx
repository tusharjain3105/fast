import { state, type LayoutProps } from "@fast/core";

import "./global.css";

// E2E fixture layout — mounts once and must STAY mounted across SPA navigation.
// The stateful layout-counter proves the layout is neither re-rendered nor reset
// when navigating between pages within the same layout group (PRD-32.5 / -36).
export default function RootLayout({ children }: LayoutProps) {
  const layoutCounter = state(0);
  return (
    <div data-testid="layout" style={{ fontFamily: "system-ui, sans-serif" }}>
      <nav data-testid="nav" style={{ display: "flex", gap: "1rem", padding: "0.5rem" }}>
        <a href="/" data-testid="link-home">
          Home
        </a>
        <a href="/user/2" data-testid="link-user">
          User 2
        </a>
        <a href="/server-nav" data-testid="link-server-nav">
          Server Nav
        </a>
      </nav>
      {/* Stateful layout widget — its state must survive SPA navigation. */}
      <button type="button" data-testid="layout-counter" onClick={() => layoutCounter.value++}>
        layout-count: <span data-testid="layout-count">{layoutCounter}</span>
      </button>
      <main>{children}</main>
    </div>
  );
}

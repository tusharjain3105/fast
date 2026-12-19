import type { LayoutProps } from "@fast/core";

export default function DocsLayout({ children }: LayoutProps) {
  return (
    <main class="docs-shell" id="main-content">
      <nav aria-label="Documentation navigation" class="docs-nav">
        <a href="/docs">Documentation home</a>
        <a href="/docs/getting-started">Get started</a>
        <a href="/docs/reference">Reference guide</a>
      </nav>
      <div class="docs-body">{children}</div>
    </main>
  );
}

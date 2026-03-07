// Root layout — applies to all routes.
// The dev server only picks up _layout.tsx at the pages/ root, so the
// rendering navigation lives here rather than in pages/rendering/_layout.tsx.

const NAV_LINKS = [
  { href: "/", label: "Home" },
  { href: "/rendering/static", label: "Static" },
  { href: "/rendering/ppr", label: "PPR" },
  { href: "/rendering/isr", label: "ISR" },
  { href: "/rendering/ssr", label: "SSR" },
  { href: "/rendering/client", label: "Client" },
];

const BADGE_COLORS: Record<string, string> = {
  "/rendering/static": "#10b981",
  "/rendering/ppr": "#8b5cf6",
  "/rendering/isr": "#f59e0b",
  "/rendering/ssr": "#3b82f6",
  "/rendering/client": "#ec4899",
};

export default function RootLayout({ children }: { children?: Node }) {
  return (
    <div
      style={{
        minHeight: "100vh",
        fontFamily: "system-ui, -apple-system, sans-serif",
        background: "#0f172a",
        color: "#e2e8f0",
      }}
    >
      <nav
        style={{
          display: "flex",
          alignItems: "center",
          gap: "0.5rem",
          padding: "1rem 2rem",
          background: "#1e293b",
          borderBottom: "1px solid #334155",
          flexWrap: "wrap",
        }}
      >
        <span
          style={{
            fontWeight: "700",
            fontSize: "1rem",
            color: "#38bdf8",
            marginRight: "1rem",
            letterSpacing: "-0.01em",
          }}
        >
          Fast Rendering
        </span>
        {NAV_LINKS.map((link) => (
          <a
            key={link.href}
            href={link.href}
            data-active="active"
            style={{
              padding: "0.35rem 0.85rem",
              borderRadius: "9999px",
              textDecoration: "none",
              fontSize: "0.875rem",
              fontWeight: "500",
              color: "#94a3b8",
              background: BADGE_COLORS[link.href] ? `${BADGE_COLORS[link.href]}22` : "transparent",
              border: `1px solid ${BADGE_COLORS[link.href] ?? "#334155"}`,
              transition: "opacity 0.15s",
            }}
          >
            {link.label}
          </a>
        ))}
      </nav>
      <main style={{ maxWidth: "860px", margin: "0 auto", padding: "3rem 1.5rem" }}>
        {children}
      </main>
    </div>
  );
}

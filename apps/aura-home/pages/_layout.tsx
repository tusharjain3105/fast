// ---------------------------------------------------------------------------
// Root Layout — wraps every page in Aura Home.
// Mounts once, never re-renders. Only reactive expressions update.
// ---------------------------------------------------------------------------

import { Show } from "@fast/core";

import { cartCount } from "../lib/cart";

const NAV_LINKS = [
  { href: "/", label: "Home" },
  { href: "/products", label: "Shop" },
  { href: "/checkout", label: "Checkout" },
];

export default function RootLayout({ children }: { children?: Node }) {
  return (
    <div
      style={{
        minHeight: "100vh",
        fontFamily: "'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif",
        background: "#0c0a09",
        color: "#e7e5e4",
      }}
    >
      {/* ── Header ──────────────────────────────────────────────── */}
      <header
        style={{
          position: "sticky",
          top: "0",
          zIndex: "50",
          backdropFilter: "blur(16px)",
          WebkitBackdropFilter: "blur(16px)",
          background: "rgba(12, 10, 9, 0.85)",
          borderBottom: "1px solid rgba(168, 162, 158, 0.1)",
        }}
      >
        <div
          style={{
            maxWidth: "1280px",
            margin: "0 auto",
            padding: "0 1.5rem",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            height: "4rem",
          }}
        >
          {/* Brand */}
          <a
            href="/"
            style={{
              textDecoration: "none",
              display: "flex",
              alignItems: "center",
              gap: "0.5rem",
            }}
          >
            <span
              style={{
                fontSize: "1.5rem",
                fontWeight: "700",
                letterSpacing: "-0.04em",
                background: "linear-gradient(135deg, #d97706, #f59e0b, #fbbf24)",
                WebkitBackgroundClip: "text",
                WebkitTextFillColor: "transparent",
              }}
            >
              Aura
            </span>
            <span
              style={{
                fontSize: "1.5rem",
                fontWeight: "300",
                letterSpacing: "-0.02em",
                color: "#a8a29e",
              }}
            >
              Home
            </span>
          </a>

          {/* Nav */}
          <nav style={{ display: "flex", alignItems: "center", gap: "0.25rem" }}>
            {NAV_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                data-active="active"
                style={{
                  padding: "0.4rem 0.9rem",
                  borderRadius: "9999px",
                  textDecoration: "none",
                  fontSize: "0.875rem",
                  fontWeight: "500",
                  color: "#a8a29e",
                  border: "1px solid transparent",
                  transition: "all 0.2s ease",
                }}
              >
                {link.label}
              </a>
            ))}

            {/* Cart icon with reactive badge */}
            <a
              id="cart-link"
              href="/checkout"
              style={{
                position: "relative",
                padding: "0.5rem",
                marginLeft: "0.5rem",
                textDecoration: "none",
                color: "#a8a29e",
                fontSize: "1.25rem",
                transition: "color 0.2s ease",
              }}
            >
              🛒
              <Show when={cartCount.value > 0}>
                <span
                  id="cart-badge"
                  style={{
                    position: "absolute",
                    top: "0",
                    right: "-4px",
                    minWidth: "18px",
                    height: "18px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    borderRadius: "9999px",
                    fontSize: "0.65rem",
                    fontWeight: "700",
                    background: "linear-gradient(135deg, #d97706, #f59e0b)",
                    color: "#0c0a09",
                    padding: "0 4px",
                  }}
                >
                  {cartCount.value}
                </span>
              </Show>
            </a>
          </nav>
        </div>
      </header>

      {/* ── Page Content ────────────────────────────────────────── */}
      <main>{children}</main>

      {/* ── Footer ──────────────────────────────────────────────── */}
      <footer
        style={{
          borderTop: "1px solid rgba(168, 162, 158, 0.1)",
          padding: "2rem 1.5rem",
          textAlign: "center",
          color: "#57534e",
          fontSize: "0.8rem",
        }}
      >
        <p style={{ margin: "0" }}>
          Aura Home — Built with{" "}
          <span style={{ color: "#d97706", fontWeight: "600" }}>Fast Framework</span> on Bun.
          Components run once. Only the DOM updates.
        </p>
      </footer>
    </div>
  );
}
